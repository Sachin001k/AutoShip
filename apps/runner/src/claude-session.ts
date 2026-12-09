import { spawn } from "node:child_process";
import type { AgentProfile } from "@autoship/agents";
import type { LogStreamer } from "./log.ts";
import { childEnv } from "./secrets.ts";
import { TIMINGS } from "./config.ts";

/**
 * The ONLY place that starts Claude (design doc § Risks: switching to an API key
 * later is a change here and nowhere else).
 *
 * Runs headless Claude Code (`claude -p`) with your plan login. ANTHROPIC_API_KEY is
 * stripped from the child env so the session can never silently bill an API key,
 * and --bare is never used (it ignores the plan login).
 */
export interface SessionResult {
  status: "ok" | "error" | "limit";
  sessionId?: string;
  resultText: string;
  /** When status = limit: when the usage window resets. */
  resetAt?: Date;
  costUsd?: number;
  turns?: number;
}

export interface SessionOptions {
  cwd: string;
  profile: AgentProfile;
  systemPrompt: string;
  prompt: string;
  /** Resume an earlier session (after a usage-limit pause). */
  resumeSessionId?: string;
  /** Env vars this stage's agent may see (never service tokens). */
  env?: Record<string, string>;
  log: LogStreamer;
  /** Called as soon as the session id is known, so a crash still leaves it resumable. */
  onSessionId?: (id: string) => void;
  signal?: AbortSignal;
}

const LIMIT_RE = /usage limit|hit your limit|limit reached|rate[_ ]limit|out of extra usage|quota/i;

export function buildArgs(o: SessionOptions): string[] {
  const args = [
    "-p",
    o.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--append-system-prompt",
    o.systemPrompt,
    "--permission-mode",
    "dontAsk",
    "--allowedTools",
    ...o.profile.allowedTools,
  ];
  if (o.profile.model) args.push("--model", o.profile.model);
  if (o.resumeSessionId) args.push("--resume", o.resumeSessionId);
  return args;
}

export async function runClaude(o: SessionOptions): Promise<SessionResult> {
  const bin = process.env.AUTOSHIP_CLAUDE_BIN ?? "claude";
  const child = spawn(bin, buildArgs(o), {
    cwd: o.cwd,
    env: childEnv(o.env),
    stdio: ["ignore", "pipe", "pipe"],
  });
  o.signal?.addEventListener("abort", () => child.kill("SIGTERM"));

  let sessionId: string | undefined;
  let result: SessionResult | undefined;
  let stderr = "";
  let buf = "";

  const handle = (line: string) => {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      o.log.debug(line);
      return;
    }
    if (msg.session_id && msg.session_id !== sessionId) {
      sessionId = msg.session_id as string;
      o.onSessionId?.(sessionId);
    }
    if (msg.type === "assistant") {
      for (const block of msg.message?.content ?? []) {
        if (block.type === "text" && block.text?.trim()) o.log.agent(block.text.trim());
        if (block.type === "tool_use") o.log.tool(`→ ${block.name} ${summarizeInput(block.input)}`);
      }
    } else if (msg.type === "result") {
      const text = String(msg.result ?? msg.error ?? "");
      const isLimit = Boolean(msg.is_error) && LIMIT_RE.test(text);
      result = {
        status: isLimit ? "limit" : msg.is_error || msg.subtype !== "success" ? "error" : "ok",
        sessionId,
        resultText: text,
        costUsd: msg.total_cost_usd,
        turns: msg.num_turns,
        ...(isLimit ? { resetAt: parseReset(text) } : {}),
      };
    }
  };

  child.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) handle(line);
    }
  });
  child.stderr.on("data", (d: Buffer) => {
    stderr += d.toString();
  });

  const code: number = await new Promise((res, rej) => {
    child.on("error", rej);
    child.on("close", (c) => res(c ?? 1));
  });
  if (buf.trim()) handle(buf.trim());

  if (result) return result;
  const text = stderr.trim() || `claude exited ${code} without a result`;
  if (LIMIT_RE.test(text)) return { status: "limit", sessionId, resultText: text, resetAt: parseReset(text) };
  return { status: "error", sessionId, resultText: text };
}

function summarizeInput(input: any): string {
  if (!input) return "";
  const v = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.description ?? "";
  return String(v).replace(/\s+/g, " ").slice(0, 140);
}

/**
 * Usage-limit messages carry the reset time either as an epoch ("…|1765400000")
 * or as a clock time ("resets 3pm", "resets at 15:30"). Fallback: one hour.
 */
export function parseReset(text: string, now = new Date()): Date {
  const epoch = text.match(/\|(\d{10})\b/);
  if (epoch?.[1]) return new Date(Number(epoch[1]) * 1000 + 60_000);
  const clock = text.match(/resets?(?: at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (clock?.[1]) {
    let h = Number(clock[1]);
    const m = Number(clock[2] ?? 0);
    const ap = clock[3]?.toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
    return new Date(d.getTime() + 60_000);
  }
  return new Date(now.getTime() + TIMINGS.defaultLimitWaitMs);
}
