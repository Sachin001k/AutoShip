import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

type Level = "info" | "warn" | "error" | "agent" | "tool" | "debug";

const COLORS: Record<Level, string> = {
  info: "\x1b[36m",
  warn: "\x1b[33m",
  error: "\x1b[31m",
  agent: "\x1b[37m",
  tool: "\x1b[90m",
  debug: "\x1b[90m",
};

/** Design doc § Credentials: LogStreamer masks anything that matches a stored token. */
export class LogStreamer {
  private stage = "-";

  constructor(
    private readonly file: string,
    private readonly secrets: () => string[],
    private readonly quiet = false,
  ) {
    mkdirSync(dirname(file), { recursive: true });
  }

  setStage(stage: string): void {
    this.stage = stage;
  }

  redact(text: string): string {
    let out = text;
    for (const s of this.secrets()) out = out.split(s).join("•••redacted•••");
    // Common token shapes even if not stored (e.g. printed by a CLI).
    out = out.replace(/\b(sbp_|sb_secret_|ghp_|github_pat_|vercel_)[A-Za-z0-9_]{16,}/g, "$1•••redacted•••");
    out = out.replace(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g, "•••jwt-redacted•••");
    return out;
  }

  private write(level: Level, msg: string): void {
    const clean = this.redact(msg);
    const ts = new Date().toISOString();
    appendFileSync(this.file, `${ts} [${this.stage}] ${level.toUpperCase()} ${clean}\n`);
    if (this.quiet || (level === "debug" && !process.env.AUTOSHIP_DEBUG)) return;
    const prefix = `${COLORS[level]}[${this.stage}]\x1b[0m`;
    const body = level === "agent" || level === "tool" ? clean : `${COLORS[level]}${clean}\x1b[0m`;
    console.log(`${prefix} ${body}`);
  }

  info(msg: string) {
    this.write("info", msg);
  }
  warn(msg: string) {
    this.write("warn", msg);
  }
  error(msg: string) {
    this.write("error", msg);
  }
  agent(msg: string) {
    this.write("agent", msg);
  }
  tool(msg: string) {
    this.write("tool", msg);
  }
  debug(msg: string) {
    this.write("debug", msg);
  }
}
