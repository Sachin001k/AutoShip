import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectPaths } from "./config.ts";

/**
 * One runner process per student project. The terminal and the web panel both go
 * through the CLI, so this lock keeps them from driving the same job twice.
 */
const lockFile = (slug: string) => join(projectPaths(slug).state, "runner.pid");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** PID of the runner currently working on this project, if any. */
export function runningPid(slug: string): number | undefined {
  const f = lockFile(slug);
  if (!existsSync(f)) return undefined;
  const pid = Number(readFileSync(f, "utf8").trim());
  return pid && alive(pid) ? pid : undefined;
}

const held = new Set<string>();

export function acquireLock(slug: string): void {
  if (held.has(slug)) return;
  const pid = runningPid(slug);
  if (pid && pid !== process.pid) {
    throw new Error(`Another runner (pid ${pid}) is already working on ${slug}. Wait for it, or: pnpm autoship cancel ${slug}`);
  }
  mkdirSync(projectPaths(slug).state, { recursive: true });
  writeFileSync(lockFile(slug), String(process.pid));
  held.add(slug);
  const release = () => {
    if (runningPid(slug) === process.pid) rmSync(lockFile(slug), { force: true });
  };
  process.once("exit", release);
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => {
      release();
      process.exit(130);
    });
  }
}

/** Stop the runner for this project (and, when it leads a process group, its Claude session). */
export async function stopRunner(slug: string): Promise<boolean> {
  const pid = runningPid(slug);
  if (!pid) return false;
  try {
    process.kill(-pid, "SIGTERM"); // whole group: runner + claude child (panel-started runners)
  } catch {
    process.kill(pid, "SIGTERM");
  }
  for (let i = 0; i < 20 && runningPid(slug); i++) await new Promise((r) => setTimeout(r, 250));
  return true;
}
