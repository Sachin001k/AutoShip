import "server-only";
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import type { Job } from "@autoship/core";

/**
 * Server-side helpers for the local panel. The panel never runs pipeline logic itself:
 * it reads the runner's job files and starts the runner CLI for every action, so the
 * terminal and the browser always behave the same.
 */

/** Repo root: `next dev` runs in apps/web. */
export const REPO_ROOT = resolve(process.cwd(), "..", "..");

function loadRootEnv(): void {
  const f = join(REPO_ROOT, ".env");
  if (existsSync(f)) process.loadEnvFile(f);
}
loadRootEnv();

export const AUTOSHIP_HOME = process.env.AUTOSHIP_HOME ?? join(homedir(), "AutoShipProjects");

const stateDir = (slug: string) => join(AUTOSHIP_HOME, slug, ".autoship");

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function isSlug(s: string): boolean {
  return /^[a-z0-9-]{1,48}$/.test(s);
}

export function latestJob(slug: string): Job | undefined {
  const dir = join(stateDir(slug), "jobs");
  if (!existsSync(dir)) return undefined;
  const newest = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0];
  if (!newest) return undefined;
  try {
    return JSON.parse(readFileSync(join(dir, newest.f), "utf8")) as Job;
  } catch {
    return undefined; // mid-write; the next poll gets it
  }
}

export interface JobSummary {
  slug: string;
  job?: Job;
  running: boolean;
  updatedAt: number;
}

export function listJobs(): JobSummary[] {
  if (!existsSync(/*turbopackIgnore: true*/ AUTOSHIP_HOME)) return [];
  return readdirSync(/*turbopackIgnore: true*/ AUTOSHIP_HOME)
    .filter((d) => isSlug(d) && existsSync(stateDir(d)))
    .map((slug) => {
      const job = latestJob(slug);
      const cliOut = join(stateDir(slug), "cli.out");
      const updatedAt = Math.max(
        ...[join(stateDir(slug), "job.log"), cliOut].filter(existsSync).map((f) => statSync(f).mtimeMs),
        0,
      );
      return { slug, job, running: runningPid(slug) !== undefined, updatedAt };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Same rule as the runner's lock.ts. */
export function runningPid(slug: string): number | undefined {
  const f = join(stateDir(slug), "runner.pid");
  if (!existsSync(f)) return undefined;
  const pid = Number(readFileSync(f, "utf8").trim());
  if (!pid) return undefined;
  try {
    process.kill(pid, 0);
    return pid;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM" ? pid : undefined;
  }
}

/** Last `maxBytes` of a file, starting at a line boundary. */
export function tail(file: string, maxBytes = 120_000): string {
  if (!existsSync(file)) return "";
  const size = statSync(file).size;
  const start = Math.max(0, size - maxBytes);
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
}

export function jobLogs(slug: string): { log: string; cli: string } {
  return { log: tail(join(stateDir(slug), "job.log")), cli: tail(join(stateDir(slug), "cli.out"), 20_000) };
}

/** Read a text file only if it lives inside AUTOSHIP_HOME (artifact viewer). */
export function readProjectFile(path: string): string {
  const abs = resolve(path);
  if (!abs.startsWith(resolve(/*turbopackIgnore: true*/ AUTOSHIP_HOME) + sep)) throw new Error("Outside the projects folder");
  if (abs.split(sep).some((p) => p.startsWith(".env"))) throw new Error("Env files are not shown");
  const st = statSync(abs);
  if (!st.isFile()) throw new Error("Not a file");
  if (st.size > 1_000_000) throw new Error("File too large to show");
  return readFileSync(abs, "utf8");
}

/** Env for the runner: the panel's env minus Next.js internals. The runner loads .env itself. */
function runnerEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith("__NEXT") || k.startsWith("NEXT_") || k === "NODE_OPTIONS" || k === "NODE_ENV" || k === "PORT") delete env[k];
  }
  return env;
}

const TSX = join(REPO_ROOT, "node_modules", ".bin", "tsx");
const CLI = join(REPO_ROOT, "apps", "runner", "src", "cli.ts");

/**
 * Start `autoship <args>` in the background for a project. Output goes to
 * <project>/.autoship/cli.out so errors before the job exists still show in the panel.
 * The runner leads its own process group, so cancel can stop it and its Claude session.
 */
export function startRunner(slug: string, args: string[]): void {
  mkdirSync(stateDir(slug), { recursive: true });
  const out = openSync(join(stateDir(slug), "cli.out"), "a");
  const child = spawn(TSX, [CLI, ...args], {
    cwd: REPO_ROOT,
    env: runnerEnv(),
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  closeSync(out);
}

/** Run a short CLI command and return its output (doctor). */
export function runCli(args: string[], timeoutMs = 90_000): Promise<string> {
  return new Promise((res) => {
    const child = spawn(TSX, [CLI, ...args], { cwd: REPO_ROOT, env: runnerEnv() });
    let out = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", () => {
      clearTimeout(timer);
      res(out.replace(/\x1b\[[0-9;]*m/g, ""));
    });
  });
}

export function uploadsDir(): string {
  const d = join(AUTOSHIP_HOME, "_uploads");
  mkdirSync(d, { recursive: true });
  return d;
}

export function safeFileName(name: string): string {
  const b = basename(name).replace(/[^A-Za-z0-9._-]+/g, "_");
  return b.slice(-80) || "document";
}
