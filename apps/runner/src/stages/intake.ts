import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { SpecSchema } from "@autoship/core";
import { runOk } from "../shell.ts";
import { runAgent, StageFailure, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/** Stage 1: project doc + prompt → spec.json (Intake agent). Runs in <project>/intake, before the repo exists. */
export class IntakeStage implements StageExecutor {
  readonly name = "INTAKE" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths } = ctx;
    const inputDir = join(paths.intake, "input");
    mkdirSync(inputDir, { recursive: true });

    const src = job.input.docPath;
    const ext = extname(src).toLowerCase();
    let docName = basename(src);
    if (ext === ".docx" || ext === ".doc" || ext === ".rtf" || ext === ".odt") {
      // Claude Code reads PDF/MD/TXT natively; Word files are converted with macOS textutil.
      docName = `${basename(src, ext)}.txt`;
      await runOk("textutil", ["-convert", "txt", "-output", join(inputDir, docName), src], { log: ctx.log });
    } else {
      copyFileSync(src, join(inputDir, docName));
    }
    writeFileSync(
      join(inputDir, "job.json"),
      JSON.stringify({ studentName: job.input.studentName, prompt: job.input.prompt, targets: job.input.targets }, null, 2),
    );

    const res = await runAgent(
      ctx,
      "intake",
      paths.intake,
      `Read input/${docName} and input/job.json, then write spec.json as your instructions describe.`,
    );
    if (res.status === "limit") return { kind: "limit", resetAt: res.resetAt! };

    const parsed = SpecSchema.safeParse(JSON.parse(readFileSync(join(paths.intake, "spec.json"), "utf8")));
    if (!parsed.success) throw new StageFailure(`spec.json is invalid: ${parsed.error.message.slice(0, 1000)}`);
    const spec = { ...parsed.data, targets: job.input.targets }; // operator's targets always win
    writeFileSync(join(paths.intake, "spec.json"), JSON.stringify(spec, null, 2));

    const q = spec.openQuestions.length;
    return {
      kind: "done",
      summary: `${spec.appName}: ${spec.features.length} features, ${spec.acceptanceCriteria.length} acceptance criteria, ${q} open question${q === 1 ? "" : "s"}`,
      artifacts: [{ kind: "spec", location: join(paths.intake, "spec.json") }],
    };
  }
}
