import { existsSync } from "node:fs";
import { join } from "node:path";
import type { LogStreamer } from "../log.ts";
import { run, runOk } from "../shell.ts";

/** owner/name from https://github.com/owner/name(.git), git@github.com:owner/name.git or owner/name. */
export function repoFullName(url: string): string {
  const m = url.trim().match(/github\.com[:/]([^/]+)\/([^/.\s]+)(?:\.git)?\/?$/) ?? url.trim().match(/^([^/\s]+)\/([^/\s]+)$/);
  if (!m) return url.trim(); // bare name: created under your account
  return `${m[1]}/${m[2]}`;
}

/** gh/git with your own GitHub login (gh auth login, or GH_TOKEN in the runner's env). */
export class GitAdapter {
  private env = { GH_TOKEN: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN, GIT_TERMINAL_PROMPT: "0" };

  constructor(private readonly log: LogStreamer) {}

  private gh(args: string[], cwd?: string) {
    return runOk("gh", args, { cwd, env: this.env, log: this.log });
  }
  private git(args: string[], cwd: string) {
    return runOk("git", args, { cwd, env: this.env, log: this.log });
  }

  /** Returns owner/name, creating a private repo under your account if it does not exist. */
  async ensureRepo(repo: string): Promise<string> {
    let full = repoFullName(repo);
    if (!full.includes("/")) {
      const login = (await this.gh(["api", "user", "-q", ".login"])).stdout.trim();
      full = `${login}/${full}`;
    }
    const view = await run("gh", ["repo", "view", full, "--json", "name"], { env: this.env, log: this.log });
    if (view.code !== 0) {
      this.log.info(`Creating private GitHub repo ${full}`);
      await this.gh(["repo", "create", full, "--private"]);
    }
    return full;
  }

  async clone(full: string, dir: string): Promise<void> {
    if (existsSync(join(dir, ".git"))) {
      this.log.info(`Repo already cloned at ${dir}; fetching`);
      await run("git", ["fetch", "origin"], { cwd: dir, env: this.env, log: this.log });
      return;
    }
    await this.gh(["repo", "clone", full, dir]);
  }

  /** Default branch name, or undefined for an empty repo. */
  async defaultBranch(full: string): Promise<string | undefined> {
    const r = await run("gh", ["repo", "view", full, "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"], {
      env: this.env,
      log: this.log,
    });
    return r.stdout.trim() || undefined;
  }

  async checkoutBranch(dir: string, name: string): Promise<void> {
    const exists = await run("git", ["rev-parse", "--verify", name], { cwd: dir, env: this.env });
    await this.git(exists.code === 0 ? ["checkout", name] : ["checkout", "-b", name], dir);
  }

  /** Commit everything; returns false when there was nothing to commit. */
  async commitAll(dir: string, message: string): Promise<boolean> {
    await this.git(["add", "-A"], dir);
    const clean = await run("git", ["diff", "--cached", "--quiet"], { cwd: dir });
    if (clean.code === 0) return false;
    await this.git(["commit", "-m", message], dir);
    return true;
  }

  async push(dir: string, branch: string): Promise<void> {
    await this.git(["push", "-u", "origin", branch], dir);
  }

  /**
   * Push the job branch and land it on the default branch through a squash-merged PR.
   * An empty repo has no base to open a PR against, so the branch becomes main.
   */
  async land(dir: string, full: string, branch: string, title: string, body: string): Promise<string> {
    const base = await this.defaultBranch(full);
    if (!base) {
      this.log.info("Empty repo: pushing the job branch as main");
      await this.git(["push", "origin", `${branch}:main`], dir);
      await this.git(["checkout", "-B", "main", `origin/main`], dir).catch(() => this.git(["checkout", "-B", "main"], dir));
      return "main";
    }
    await this.push(dir, branch);
    const existing = await run("gh", ["pr", "view", branch, "--json", "url", "-q", ".url"], { cwd: dir, env: this.env });
    if (existing.code !== 0) {
      await this.gh(["pr", "create", "--base", base, "--head", branch, "--title", title, "--body", body], dir);
    }
    await this.gh(["pr", "merge", branch, "--squash", "--delete-branch"], dir);
    await this.git(["checkout", base], dir);
    await this.git(["pull", "--ff-only", "origin", base], dir);
    return base;
  }
}
