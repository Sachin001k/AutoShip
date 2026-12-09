import { spawn } from "node:child_process";
import type { LogStreamer } from "./log.ts";
import { childEnv } from "./secrets.ts";

export interface RunOptions {
  cwd?: string;
  /** Extra env on top of the credential-free base env. */
  env?: Record<string, string | undefined>;
  input?: string;
  log?: LogStreamer;
  /** Stream output lines to the log as they arrive. */
  stream?: boolean;
  timeoutMs?: number;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    opts.log?.debug(`$ ${cmd} ${args.join(" ")}${opts.cwd ? `  (in ${opts.cwd})` : ""}`);
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: childEnv(opts.env),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = opts.timeoutMs ? setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs) : undefined;
    child.stdout.on("data", (d: Buffer) => {
      stdout += d;
      if (opts.stream) for (const l of d.toString().split("\n")) if (l.trim()) opts.log?.tool(l);
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d;
      if (opts.stream) for (const l of d.toString().split("\n")) if (l.trim()) opts.log?.tool(l);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

export class CommandError extends Error {
  constructor(
    cmd: string,
    public readonly result: RunResult,
  ) {
    const tail = (result.stderr || result.stdout).trim().split("\n").slice(-15).join("\n");
    super(`\`${cmd}\` exited ${result.code}:\n${tail}`);
  }
}

export async function runOk(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) throw new CommandError(`${cmd} ${args.slice(0, 3).join(" ")}`, r);
  return r;
}

/** Parse the last JSON value a CLI printed (CLIs often print warnings before it). */
export function lastJson<T = unknown>(text: string): T {
  const trimmed = text.trim();
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch !== "{" && ch !== "[") continue;
    try {
      return JSON.parse(trimmed.slice(i)) as T;
    } catch {
      /* keep scanning */
    }
  }
  throw new Error(`No JSON found in output: ${trimmed.slice(0, 200)}`);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
