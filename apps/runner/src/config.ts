import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Repo-root .env (git-ignored). Variables already set in the shell win; skipped under `node --test`. */
export const DOTENV = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".env");
if (existsSync(DOTENV) && !process.env.NODE_TEST_CONTEXT) process.loadEnvFile(DOTENV);

/** Where student projects live. Outside this repo on purpose, so its CLAUDE.md never leaks into student sessions. */
export const AUTOSHIP_HOME = process.env.AUTOSHIP_HOME ?? join(homedir(), "AutoShipProjects");

/** Runner config + secrets (chmod 600). */
export const CONFIG_DIR = process.env.AUTOSHIP_CONFIG_DIR ?? join(homedir(), ".autoship");

export function projectPaths(slug: string) {
  const root = join(AUTOSHIP_HOME, slug);
  return {
    root,
    intake: join(root, "intake"),
    repo: join(root, "repo"),
    state: join(root, ".autoship"),
    jobs: join(root, ".autoship", "jobs"),
  };
}

/** Polling and timeouts, overridable for tests. */
export const TIMINGS = {
  supabaseReadyMs: 10 * 60_000,
  domainVerifyMs: 30 * 60_000,
  easBuildMs: 120 * 60_000,
  pollMs: Number(process.env.AUTOSHIP_POLL_MS ?? 20_000),
  defaultLimitWaitMs: 60 * 60_000,
};
