import { join } from "node:path";
import type { ArtifactKind } from "@autoship/core";
import { EasAdapter, type EasPlatform } from "../adapters/eas.ts";
import { GitAdapter, repoFullName } from "../adapters/git.ts";
import { SupabaseAdapter } from "../adapters/supabase.ts";
import { readManifest, StageFailure, type StageContext, type StageExecutor, type StageResult } from "./types.ts";

/**
 * Stage 9 (code): Android + iOS production builds on EAS, optionally submitted to
 * Play Console (internal track) and TestFlight. Runs after SHIP, on the merged main branch.
 */
export class MobileStage implements StageExecutor {
  readonly name = "MOBILE" as const;

  async execute(ctx: StageContext): Promise<StageResult> {
    const { job, paths, log, secrets } = ctx;
    const m = readManifest(paths.repo);
    if (!m.mobile) throw new StageFailure("Targets include android/ios but autoship.json has no `mobile` section");
    const dir = join(paths.repo, m.mobile.dir);
    const platforms = job.input.targets.filter((t): t is EasPlatform => t === "android" || t === "ios");

    const eas = new EasAdapter(secrets, log);
    log.info(`EAS account: ${await eas.whoami(dir)}`);
    await eas.ensureProject(dir);
    if (job.project.supabaseProjectRef) {
      const keys = await new SupabaseAdapter(secrets, log).getKeys(job.project.supabaseProjectRef);
      eas.writeBuildEnv(dir, { EXPO_PUBLIC_SUPABASE_URL: keys.url, EXPO_PUBLIC_SUPABASE_ANON_KEY: keys.anonKey });
    }
    const git = new GitAdapter(log);
    if (await git.commitAll(paths.repo, "chore(mobile): EAS project and build env")) {
      await git.push(paths.repo, (await git.defaultBranch(repoFullName(job.project.repoUrl))) ?? "main");
    }

    const started = await eas.startBuilds(dir, platforms, "production");
    log.info(`Started ${started.map((b) => `${b.platform} ${b.id}`).join(", ")} — usually 10–30 min`);
    const builds = await Promise.all(started.map((b) => eas.waitForBuild(dir, b)));

    const failed = builds.filter((b) => b.status !== "FINISHED");
    if (failed.length) {
      const hint = failed.some((b) => b.platform === "ios")
        ? "\niOS: if credentials are missing, run once: cd " + dir + " && npx eas-cli credentials -p ios"
        : "";
      throw new StageFailure(`${failed.map((b) => `${b.platform}: ${b.error}`).join("; ")}${hint}`);
    }

    if (job.input.submitToStores) {
      for (const b of builds) {
        log.info(`Submitting ${b.platform} build to ${b.platform === "android" ? "Play Console (internal)" : "TestFlight"}`);
        await eas.submit(dir, b);
      }
    }

    return {
      kind: "done",
      summary: builds.map((b) => `${b.platform}: ${b.artifactUrl}`).join("; ") + (job.input.submitToStores ? " (submitted)" : ""),
      artifacts: builds.map((b) => ({
        kind: (b.platform === "android" ? "android_build" : "ios_build") as ArtifactKind,
        location: b.artifactUrl ?? b.id,
      })),
    };
  }
}
