import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installKit } from "@autoship/agents/install-kit";
import { GitAdapter } from "../adapters/git.ts";
import type { StageContext, StageExecutor, StageResult } from "./types.ts";

const IGNORES = [".env", ".env.local", ".env*.local", ".vercel", "node_modules", "qa/test-results", "qa/playwright-report"];

/** Stage 2 (code): repo exists, cloned, on branch autoship/<job-id>, spec + agent kit committed. */
export class WorkspaceStage implements StageExecutor {
  readonly name = "WORKSPACE" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths, log } = ctx;
    const git = new GitAdapter(log);
    const full = await git.ensureRepo(job.input.repoUrl);
    job.project.repoUrl = `https://github.com/${full}`;
    ctx.save();

    mkdirSync(paths.root, { recursive: true });
    await git.clone(full, paths.repo);
    const branch = `autoship/${job.id}`;
    await git.checkoutBranch(paths.repo, branch);

    mkdirSync(join(paths.repo, "autoship"), { recursive: true });
    copyFileSync(join(paths.intake, "spec.json"), join(paths.repo, "autoship", "spec.json"));
    installKit(paths.repo);

    const gi = join(paths.repo, ".gitignore");
    const current = existsSync(gi) ? readFileSync(gi, "utf8") : "";
    const missing = IGNORES.filter((l) => !current.split("\n").includes(l));
    if (missing.length) {
      if (!current) writeFileSync(gi, "");
      appendFileSync(gi, `${current && !current.endsWith("\n") ? "\n" : ""}# AutoShip\n${missing.join("\n")}\n`);
    }

    await git.commitAll(paths.repo, "chore(autoship): add spec and agent kit");
    return { kind: "done", summary: `${full} cloned to ${paths.repo}, branch ${branch}` };
  }
}
