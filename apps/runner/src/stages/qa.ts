import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_BUILD_ROUNDS, QaResultSchema } from "@autoship/core";
import { readManifest, runAgent, StageFailure, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/**
 * Stage 6: QA agent runs the app (web, and the Expo app in a browser) against every
 * acceptance criterion. Failures loop back to BUILD at most MAX_BUILD_ROUNDS times;
 * after that the report goes to Gate B and you decide.
 */
export class QaStage implements StageExecutor {
  readonly name = "QA" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths, log } = ctx;
    const m = readManifest(paths.repo);
    const how = [
      m.web && `web: ${m.web.devCommand} in ${m.web.dir}, open ${m.web.devUrl}`,
      m.mobile && `mobile: ${m.mobile.webPreviewCommand} in ${m.mobile.dir}, open ${m.mobile.webPreviewUrl}`,
    ]
      .filter(Boolean)
      .join("; ");
    const res = await runAgent(ctx, "qa", paths.repo, `QA round ${job.buildRound}. How to run: ${how}.`);
    if (res.status === "limit") return { kind: "limit", resetAt: res.resetAt! };

    const parsed = QaResultSchema.safeParse(JSON.parse(readFileSync(join(paths.repo, "qa/qa-result.json"), "utf8")));
    if (!parsed.success) throw new StageFailure(`qa/qa-result.json is invalid: ${parsed.error.message.slice(0, 800)}`);
    const r = parsed.data;
    const failed = r.criteria.filter((c) => c.status === "fail");
    const skipped = r.criteria.filter((c) => c.status === "skipped").length;
    const summary = `${r.criteria.length - failed.length - skipped} pass, ${failed.length} fail, ${skipped} skipped (round ${job.buildRound})`;
    const artifacts = [{ kind: "qa_report" as const, location: join(paths.repo, "qa/qa-report.md") }];

    if (failed.length && job.buildRound < MAX_BUILD_ROUNDS) {
      log.warn(`QA failed: ${summary}. Sending failures back to BUILD.`);
      const report = readFileSync(join(paths.repo, "qa/qa-report.md"), "utf8");
      return {
        kind: "done",
        summary,
        artifacts,
        next: "BUILD",
        feedback: `QA round ${job.buildRound} failed these criteria:\n${failed.map((f) => `- ${f.id}: ${f.note}`).join("\n")}\n\nFull report (qa/qa-report.md):\n${report.slice(0, 6000)}`,
      };
    }
    if (failed.length) log.warn(`QA still failing after ${MAX_BUILD_ROUNDS} rounds; you decide at Gate B.`);
    return { kind: "done", summary, artifacts };
  }
}
