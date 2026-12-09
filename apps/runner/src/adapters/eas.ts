import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LogStreamer } from "../log.ts";
import type { SecretStore } from "../secrets.ts";
import { lastJson, run, runOk, sleep } from "../shell.ts";
import { TIMINGS } from "../config.ts";

export type EasPlatform = "android" | "ios";
export type EasProfile = "preview" | "production";

export interface EasBuild {
  id: string;
  platform: EasPlatform;
  status: string;
  /** .apk / .aab / .ipa download URL once finished. */
  artifactUrl?: string;
  error?: string;
}

/**
 * Expo Application Services: builds Android (.apk/.aab) and iOS (.ipa) in Expo's
 * cloud, so no Xcode or Android Studio is needed on the runner machine.
 *
 * Needs EXPO_TOKEN. iOS also needs an Apple Developer account; with the App Store
 * Connect API key (EXPO_ASC_*), EAS creates certificates and profiles itself.
 */
export class EasAdapter {
  constructor(
    private readonly secrets: SecretStore,
    private readonly log: LogStreamer,
  ) {}

  private env(): Record<string, string | undefined> {
    return {
      EXPO_TOKEN: this.secrets.require("EXPO_TOKEN", "builds Android/iOS apps with EAS"),
      EXPO_ASC_API_KEY_PATH: this.secrets.get("EXPO_ASC_API_KEY_PATH"),
      EXPO_ASC_KEY_ID: this.secrets.get("EXPO_ASC_KEY_ID"),
      EXPO_ASC_ISSUER_ID: this.secrets.get("EXPO_ASC_ISSUER_ID"),
      EXPO_APPLE_TEAM_ID: this.secrets.get("EXPO_APPLE_TEAM_ID"),
      CI: "1",
    };
  }

  private eas(args: string[], cwd: string, stream = false) {
    return runOk("npx", ["--yes", "eas-cli@latest", ...args], {
      cwd,
      env: this.env(),
      log: this.log,
      stream,
      timeoutMs: 20 * 60_000,
    });
  }

  async whoami(cwd: string): Promise<string> {
    return (await this.eas(["whoami"], cwd)).stdout.trim().split("\n").pop() ?? "";
  }

  /** Create the EAS project (writes extra.eas.projectId into app.json) if not done yet. */
  async ensureProject(mobileDir: string): Promise<void> {
    const appJson = join(mobileDir, "app.json");
    if (existsSync(appJson)) {
      const cfg = JSON.parse(readFileSync(appJson, "utf8"));
      if (cfg?.expo?.extra?.eas?.projectId) return;
    }
    this.log.info("Creating the EAS project");
    await this.eas(["init", "--non-interactive", "--force"], mobileDir, true);
  }

  /**
   * Put the app's public Supabase values into eas.json build profiles. EXPO_PUBLIC_* values
   * are compiled into the app and readable by anyone with the binary, so this is not a secret.
   */
  writeBuildEnv(mobileDir: string, vars: Record<string, string>): void {
    const file = join(mobileDir, "eas.json");
    const eas = existsSync(file)
      ? JSON.parse(readFileSync(file, "utf8"))
      : {
          cli: { appVersionSource: "remote" },
          build: {
            preview: { distribution: "internal", android: { buildType: "apk" } },
            production: { autoIncrement: true },
          },
          submit: { production: { android: { track: "internal" } } },
        };
    eas.build ??= {};
    for (const profile of ["preview", "production"] as const) {
      eas.build[profile] ??= {};
      eas.build[profile].env = { ...(eas.build[profile].env ?? {}), ...vars };
    }
    writeFileSync(file, JSON.stringify(eas, null, 2) + "\n");
  }

  /** Start builds without waiting; returns one build per platform. */
  async startBuilds(mobileDir: string, platforms: EasPlatform[], profile: EasProfile): Promise<EasBuild[]> {
    const platform = platforms.length === 2 ? "all" : platforms[0]!;
    const r = await this.eas(
      ["build", "--platform", platform, "--profile", profile, "--non-interactive", "--no-wait", "--json"],
      mobileDir,
    );
    const builds = lastJson<{ id: string; platform: string; status: string }[]>(r.stdout);
    return builds.map((b) => ({ id: b.id, platform: b.platform.toLowerCase() as EasPlatform, status: b.status }));
  }

  async waitForBuild(mobileDir: string, build: EasBuild): Promise<EasBuild> {
    const deadline = Date.now() + TIMINGS.easBuildMs;
    let last = "";
    while (Date.now() < deadline) {
      const r = await run("npx", ["--yes", "eas-cli@latest", "build:view", build.id, "--json"], {
        cwd: mobileDir,
        env: this.env(),
      });
      if (r.code === 0) {
        const v = lastJson<{ status: string; artifacts?: { buildUrl?: string; applicationArchiveUrl?: string }; error?: { message?: string } }>(
          r.stdout,
        );
        const status = v.status.toUpperCase();
        if (status !== last) this.log.info(`EAS ${build.platform} build ${build.id}: ${status}`);
        last = status;
        if (status === "FINISHED")
          return { ...build, status, artifactUrl: v.artifacts?.buildUrl ?? v.artifacts?.applicationArchiveUrl };
        if (status === "ERRORED" || status === "CANCELED")
          return { ...build, status, error: v.error?.message ?? "build failed; see the build page on expo.dev" };
      }
      await sleep(TIMINGS.pollMs * 3);
    }
    return { ...build, status: "TIMEOUT", error: `not finished after ${TIMINGS.easBuildMs / 60000} min` };
  }

  /**
   * Submit a finished production build: Android → Play Console internal track,
   * iOS → TestFlight. Store credentials are written into eas.json only for this call
   * and the file is restored afterwards, so no local paths get committed.
   */
  async submit(mobileDir: string, build: EasBuild): Promise<void> {
    const file = join(mobileDir, "eas.json");
    const original = readFileSync(file, "utf8");
    const eas = JSON.parse(original);
    eas.submit ??= {};
    eas.submit.production ??= {};
    if (build.platform === "android") {
      const key = this.secrets.require("GOOGLE_SERVICE_ACCOUNT_KEY_PATH", "uploads the Android build to Play Console");
      eas.submit.production.android = { track: "internal", ...(eas.submit.production.android ?? {}), serviceAccountKeyPath: key };
    } else {
      eas.submit.production.ios = {
        ...(eas.submit.production.ios ?? {}),
        ascApiKeyPath: this.secrets.require("EXPO_ASC_API_KEY_PATH", "uploads the iOS build to TestFlight"),
        ascApiKeyId: this.secrets.require("EXPO_ASC_KEY_ID", "uploads the iOS build to TestFlight"),
        ascApiKeyIssuerId: this.secrets.require("EXPO_ASC_ISSUER_ID", "uploads the iOS build to TestFlight"),
      };
    }
    writeFileSync(file, JSON.stringify(eas, null, 2));
    try {
      await this.eas(
        ["submit", "--platform", build.platform, "--id", build.id, "--profile", "production", "--non-interactive"],
        mobileDir,
        true,
      );
    } finally {
      writeFileSync(file, original);
    }
  }
}
