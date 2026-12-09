import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LogStreamer } from "../log.ts";
import type { SecretStore } from "../secrets.ts";
import { runOk, sleep } from "../shell.ts";
import { TIMINGS } from "../config.ts";
import type { DnsRecord } from "./dns.ts";

const API = "https://api.vercel.com";

/** Vercel REST API + CLI with your account token. */
export class VercelAdapter {
  constructor(
    private readonly secrets: SecretStore,
    private readonly log: LogStreamer,
  ) {}

  private get token() {
    return this.secrets.require("VERCEL_TOKEN", "deploys the web app");
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const team = this.secrets.get("VERCEL_TEAM_ID");
    const url = new URL(`${API}${path}`);
    if (team) url.searchParams.set("teamId", team);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`Vercel ${method} ${path}: ${res.status} ${text.slice(0, 400)}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  private cliArgs(args: string[]): string[] {
    const team = this.secrets.get("VERCEL_TEAM_ID");
    return [...args, "--token", this.token, ...(team ? ["--scope", team] : [])];
  }

  /** Link the repo root to a Vercel project (created if missing) and point it at the web app folder. */
  async linkProject(repoDir: string, name: string, webDir: string): Promise<string> {
    await runOk("vercel", this.cliArgs(["link", "--yes", "--project", name]), { cwd: repoDir, log: this.log });
    const { projectId } = JSON.parse(readFileSync(join(repoDir, ".vercel", "project.json"), "utf8")) as {
      projectId: string;
    };
    await this.api("PATCH", `/v9/projects/${projectId}`, {
      framework: "nextjs",
      rootDirectory: webDir === "." ? null : webDir,
    });
    return projectId;
  }

  async setEnv(projectId: string, vars: Record<string, string>): Promise<void> {
    const body = Object.entries(vars).map(([key, value]) => ({
      key,
      value,
      type: key.startsWith("NEXT_PUBLIC_") ? "plain" : "encrypted",
      target: ["production", "preview", "development"],
    }));
    await this.api("POST", `/v10/projects/${projectId}/env?upsert=true`, body);
  }

  /** Deploys from the repo root; returns the deployment URL. */
  async deploy(repoDir: string, prod: boolean): Promise<string> {
    const r = await runOk("vercel", this.cliArgs(["deploy", "--yes", ...(prod ? ["--prod"] : [])]), {
      cwd: repoDir,
      log: this.log,
      timeoutMs: 30 * 60_000,
    });
    const url = r.stdout.trim().split("\n").reverse().find((l) => l.startsWith("https://"));
    if (!url) throw new Error(`vercel deploy printed no URL:\n${r.stdout.slice(-500)}`);
    return url.trim();
  }

  /** Adds apex + www to the project; returns the DNS records Vercel expects. */
  async addDomain(projectId: string, domain: string): Promise<DnsRecord[]> {
    for (const name of [domain, `www.${domain}`]) {
      try {
        await this.api("POST", `/v10/projects/${projectId}/domains`, {
          name,
          ...(name.startsWith("www.") ? { redirect: domain, redirectStatusCode: 308 } : {}),
        });
      } catch (e) {
        if ((e as { status?: number }).status !== 409) throw e; // 409 = already on this project
      }
    }
    // Values come from Vercel's response, not hard-coded (design doc § DNS step).
    const cfg = await this.api<{
      recommendedIPv4?: { rank: number; value: string[] }[];
      recommendedCNAME?: { rank: number; value: string }[];
    }>("GET", `/v6/domains/${domain}/config?projectIdOrName=${projectId}`);
    const wwwCfg = await this.api<{ recommendedCNAME?: { rank: number; value: string }[] }>(
      "GET",
      `/v6/domains/www.${domain}/config?projectIdOrName=${projectId}`,
    );
    const ip = cfg.recommendedIPv4?.sort((a, b) => a.rank - b.rank)[0]?.value[0];
    const cname = wwwCfg.recommendedCNAME?.sort((a, b) => a.rank - b.rank)[0]?.value;
    if (!ip || !cname) throw new Error(`Vercel returned no recommended DNS values for ${domain}: ${JSON.stringify(cfg)}`);
    return [
      { type: "A", name: "@", value: ip, ttl: 3600 },
      { type: "CNAME", name: "www", value: cname.replace(/\.$/, ""), ttl: 3600 },
    ];
  }

  async waitForDomain(projectId: string, domain: string): Promise<boolean> {
    const deadline = Date.now() + TIMINGS.domainVerifyMs;
    while (Date.now() < deadline) {
      const cfg = await this.api<{ misconfigured: boolean }>("GET", `/v6/domains/${domain}/config?projectIdOrName=${projectId}`);
      if (!cfg.misconfigured) return true;
      this.log.info(`Waiting for DNS on ${domain} to point at Vercel…`);
      await sleep(TIMINGS.pollMs * 3);
    }
    return false;
  }
}
