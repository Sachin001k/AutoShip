import { GitAdapter, repoFullName } from "../adapters/git.ts";
import { SupabaseAdapter } from "../adapters/supabase.ts";
import { VercelAdapter } from "../adapters/vercel.ts";
import { readManifest, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/** Stage 7 (code): merge to main; if the project has a web target, Vercel production deploy. */
export class ShipStage implements StageExecutor {
  readonly name = "SHIP" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths, log, secrets } = ctx;
    const git = new GitAdapter(log);
    const full = repoFullName(job.project.repoUrl);
    const branch = `autoship/${job.id}`;
    await git.commitAll(paths.repo, "chore(autoship): final changes before ship");

    const base = await git.land(
      paths.repo,
      full,
      branch,
      `AutoShip: ${job.input.studentName}`,
      `Built by AutoShip job ${job.id}.\n\nSpec: autoship/spec.json · Design: docs/ · QA: qa/qa-report.md`,
    );
    log.info(`Merged into ${base}`);

    const m = readManifest(paths.repo);
    if (!m.web || !job.input.targets.includes("web")) return { kind: "done", summary: `Merged into ${base}` };

    const vercel = new VercelAdapter(secrets, log);
    const projectId = await vercel.linkProject(paths.repo, `autoship-${job.project.slug}`, m.web.dir);
    job.project.vercelProjectId = projectId;
    ctx.save();
    if (job.project.supabaseProjectRef) {
      const keys = await new SupabaseAdapter(secrets, log).getKeys(job.project.supabaseProjectRef);
      await vercel.setEnv(projectId, { NEXT_PUBLIC_SUPABASE_URL: keys.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: keys.anonKey });
    }
    const url = await vercel.deploy(paths.repo, true);
    return {
      kind: "done",
      summary: `Merged into ${base}; web live at ${url}`,
      artifacts: [{ kind: "web_url", location: url }],
    };
  }
}
