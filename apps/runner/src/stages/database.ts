import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Manifest } from "@autoship/core";
import { GitAdapter } from "../adapters/git.ts";
import { SupabaseAdapter, type SupabaseKeys } from "../adapters/supabase.ts";
import { readManifest, runAgent, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/**
 * Stage 4: the Database agent writes migrations (files only); the SupabaseAdapter
 * creates the project and applies them. The model never sees the access token.
 */
export class DatabaseStage implements StageExecutor {
  readonly name = "DATABASE" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths, log, secrets } = ctx;
    const res = await runAgent(ctx, "database", paths.repo, "Write the Supabase migrations and seed data for docs/db-schema.sql.");
    if (res.status === "limit") return { kind: "limit", resetAt: res.resetAt! };

    const supabase = new SupabaseAdapter(secrets, log);
    const pwKey = `SUPABASE_DB_PASSWORD__${job.project.slug}`;
    if (!job.project.supabaseProjectRef) {
      log.info(`Creating Supabase project autoship-${job.project.slug}`);
      const { ref, dbPassword } = await supabase.createProject(`autoship-${job.project.slug}`);
      secrets.set(pwKey, dbPassword);
      job.project.supabaseProjectRef = ref;
      ctx.save();
    }
    const ref = job.project.supabaseProjectRef;
    const dbPassword = secrets.getProjectValue(pwKey);
    if (!dbPassword) throw new Error(`No stored DB password for ${ref} (${pwKey} in ~/.autoship/secrets.json)`);

    await supabase.waitUntilHealthy(ref);
    await supabase.applyMigrations(paths.repo, ref, dbPassword);
    const keys = await supabase.getKeys(ref);
    writeEnvFiles(paths.repo, readManifest(paths.repo), keys);

    await new GitAdapter(log).commitAll(paths.repo, "db: supabase migrations and seed");
    return { kind: "done", summary: `Supabase project ${ref} ready, migrations applied, .env.local written` };
  }
}

/** Public URL + anon key only; RLS protects the data. */
export function writeEnvFiles(repoDir: string, m: Manifest, keys: SupabaseKeys): void {
  if (m.web) {
    const dir = join(repoDir, m.web.dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, ".env.local"),
      `NEXT_PUBLIC_SUPABASE_URL=${keys.url}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${keys.anonKey}\n`,
    );
  }
  if (m.mobile) {
    const dir = join(repoDir, m.mobile.dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, ".env.local"),
      `EXPO_PUBLIC_SUPABASE_URL=${keys.url}\nEXPO_PUBLIC_SUPABASE_ANON_KEY=${keys.anonKey}\n`,
    );
  }
}
