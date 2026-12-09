import { GitAdapter } from "../adapters/git.ts";
import { feedbackBlock, readManifest, runAgent, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/** Stage 5: Builder agent writes the app (web and/or mobile), one commit per feature. */
export class BuildStage implements StageExecutor {
  readonly name = "BUILD" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths } = ctx;
    const m = readManifest(paths.repo);
    if (!ctx.resumeSessionId) job.buildRound += 1;
    ctx.save();
    const what = [m.web && `the web app in ${m.web.dir}`, m.mobile && `the Android/iOS app in ${m.mobile.dir}`]
      .filter(Boolean)
      .join(" and ");
    const res = await runAgent(
      ctx,
      "builder",
      paths.repo,
      `Build ${what} (build round ${job.buildRound}). Follow autoship/spec.json, docs/ and autoship.json.${feedbackBlock(job)}`,
    );
    if (res.status === "limit") return { kind: "limit", resetAt: res.resetAt! };
    await new GitAdapter(ctx.log).commitAll(paths.repo, `build: round ${job.buildRound} leftovers`);
    return { kind: "done", summary: `Build round ${job.buildRound} finished` };
  }
}
