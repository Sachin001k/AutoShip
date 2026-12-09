import { join } from "node:path";
import { GitAdapter } from "../adapters/git.ts";
import { feedbackBlock, readManifest, runAgent, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/** Stage 3: Architect agent writes docs/ + autoship.json. Gate A follows. */
export class DesignStage implements StageExecutor {
  readonly name = "DESIGN" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { paths, job } = ctx;
    const res = await runAgent(
      ctx,
      "architect",
      paths.repo,
      `Design the application in autoship/spec.json. Targets: ${job.input.targets.join(", ")}. Project slug: ${job.project.slug}.${feedbackBlock(job)}`,
    );
    if (res.status === "limit") return { kind: "limit", resetAt: res.resetAt! };

    const m = readManifest(paths.repo); // validates autoship.json
    await new GitAdapter(ctx.log).commitAll(paths.repo, "docs: design (HLD, LLD, class diagram, schema)");
    const parts = [m.web && `web in ${m.web.dir}`, m.mobile && `mobile in ${m.mobile.dir}`].filter(Boolean);
    return {
      kind: "done",
      summary: `Design docs written; ${parts.join(", ")}`,
      artifacts: [
        { kind: "hld", location: join(paths.repo, "docs/HLD.md") },
        { kind: "lld", location: join(paths.repo, "docs/LLD.md") },
        { kind: "class_diagram", location: join(paths.repo, "docs/class-diagram.md") },
        { kind: "schema", location: join(paths.repo, "docs/db-schema.sql") },
        { kind: "manifest", location: join(paths.repo, "autoship.json") },
      ],
    };
  }
}
