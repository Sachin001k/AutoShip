import { randomBytes } from "node:crypto";
import type { LogStreamer } from "../log.ts";
import type { SecretStore } from "../secrets.ts";
import { lastJson, runOk, sleep } from "../shell.ts";
import { TIMINGS } from "../config.ts";

export interface SupabaseKeys {
  url: string;
  anonKey: string;
}

const API = "https://api.supabase.com/v1";

/** Supabase CLI + Management API with your personal access token. Only the runner holds the token. */
export class SupabaseAdapter {
  constructor(
    private readonly secrets: SecretStore,
    private readonly log: LogStreamer,
  ) {}

  private get token() {
    return this.secrets.require("SUPABASE_ACCESS_TOKEN", "creates the student's Supabase project");
  }

  private async api<T>(path: string): Promise<T> {
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${this.token}` } });
    if (!res.ok) throw new Error(`Supabase API ${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  private cli(args: string[], cwd?: string, extraEnv: Record<string, string> = {}) {
    return runOk("supabase", args, {
      cwd,
      env: { SUPABASE_ACCESS_TOKEN: this.token, ...extraEnv },
      log: this.log,
      stream: true,
    });
  }

  /** Creates a project and returns its ref + the generated DB password (stored by the caller). */
  async createProject(name: string): Promise<{ ref: string; dbPassword: string }> {
    const org = this.secrets.require("SUPABASE_ORG_ID", "which Supabase org new projects go in");
    const region = this.secrets.get("SUPABASE_REGION") ?? "ap-south-1";
    const dbPassword = randomBytes(18).toString("base64url");
    const r = await this.cli([
      "projects",
      "create",
      name,
      "--org-id",
      org,
      "--region",
      region,
      "--db-password",
      dbPassword,
      "-o",
      "json",
    ]);
    const created = lastJson<{ id?: string; ref?: string }>(r.stdout);
    const ref = created.ref ?? created.id;
    if (!ref) throw new Error(`Could not read project ref from: ${r.stdout.slice(0, 300)}`);
    return { ref, dbPassword };
  }

  async waitUntilHealthy(ref: string): Promise<void> {
    const deadline = Date.now() + TIMINGS.supabaseReadyMs;
    while (Date.now() < deadline) {
      const p = await this.api<{ status: string }>(`/projects/${ref}`);
      if (p.status === "ACTIVE_HEALTHY") return;
      this.log.info(`Supabase project ${ref}: ${p.status}, waiting…`);
      await sleep(TIMINGS.pollMs);
    }
    throw new Error(`Supabase project ${ref} not healthy after ${TIMINGS.supabaseReadyMs / 60000} min`);
  }

  /** Public URL + anon (publishable) key. The service key is never fetched: no stage needs it. */
  async getKeys(ref: string): Promise<SupabaseKeys> {
    const keys = await this.api<{ name: string; api_key: string; type?: string }[]>(`/projects/${ref}/api-keys`);
    const anon = keys.find((k) => k.name === "anon") ?? keys.find((k) => k.type === "publishable");
    if (!anon) throw new Error(`No anon/publishable key returned for ${ref}`);
    return { url: `https://${ref}.supabase.co`, anonKey: anon.api_key };
  }

  /** Link the repo and push migrations (+ seed.sql). */
  async applyMigrations(repoDir: string, ref: string, dbPassword: string): Promise<void> {
    const env = { SUPABASE_DB_PASSWORD: dbPassword };
    await this.cli(["link", "--project-ref", ref], repoDir, env);
    await this.cli(["db", "push", "--include-seed", "--yes"], repoDir, env);
  }

  /** Lists projects in the org: used by `autoship doctor` to warn about the free-tier cap. */
  async countActiveProjects(): Promise<number> {
    const list = await this.api<{ status: string }[]>(`/projects`);
    return list.filter((p) => p.status === "ACTIVE_HEALTHY").length;
  }
}
