import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StageContext, StageExecutor, StageResult } from "./types.ts";

/** Stage 10 (code): one summary file per job. */
export class ReportStage implements StageExecutor {
  readonly name = "REPORT" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths } = ctx;
    const a = (k: string) => job.artifacts.filter((x) => x.kind === k).map((x) => x.location);
    const lines = [
      `# ${job.input.studentName} — AutoShip report`,
      "",
      `Job ${job.id} · targets ${job.input.targets.join(", ")} · ${job.buildRound} build round(s)`,
      "",
      "| What | Where |",
      "| --- | --- |",
      `| Repo | ${job.project.repoUrl} |`,
      ...a("web_url").map((u) => `| Web | ${u} |`),
      ...a("android_build").map((u) => `| Android build | ${u} |`),
      ...a("ios_build").map((u) => `| iOS build | ${u} |`),
      job.project.supabaseProjectRef
        ? `| Supabase | https://supabase.com/dashboard/project/${job.project.supabaseProjectRef} |`
        : "",
      `| Design docs | ${join(paths.repo, "docs")} |`,
      `| QA report | ${join(paths.repo, "qa/qa-report.md")} |`,
      "",
      "## Timeline",
      "",
      ...job.stages.map((s) => `- ${s.name} (${s.status}): ${s.summary ?? ""}`),
    ].filter((l) => l !== "");
    const file = join(paths.root, "REPORT.md");
    writeFileSync(file, lines.join("\n") + "\n");
    return { kind: "done", summary: `Report at ${file}`, artifacts: [{ kind: "report", location: file }] };
  }
}
