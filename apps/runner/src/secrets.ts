import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "./config.ts";

/**
 * Every secret the runner may use. Phase 1 reads them from the environment or
 * ~/.autoship/secrets.json (chmod 600). Phase 2 swaps this for Supabase Vault
 * behind the same interface.
 */
export const SECRET_NAMES = [
  "VERCEL_TOKEN",
  "VERCEL_TEAM_ID",
  "SUPABASE_ACCESS_TOKEN",
  "SUPABASE_ORG_ID",
  "SUPABASE_REGION",
  "EXPO_TOKEN",
  "HOSTINGER_API_TOKEN",
  "GODADDY_API_KEY",
  "GODADDY_API_SECRET",
  // Apple App Store Connect API key (iOS credentials + TestFlight submit)
  "EXPO_ASC_API_KEY_PATH",
  "EXPO_ASC_KEY_ID",
  "EXPO_ASC_ISSUER_ID",
  "EXPO_APPLE_TEAM_ID",
  // Google Play service account JSON (Android submit)
  "GOOGLE_SERVICE_ACCOUNT_KEY_PATH",
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/** Not secret, but must never reach Claude sessions or child tools unless needed. */
const STRIP_FROM_CHILD_ENV = [...SECRET_NAMES, "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"];

const FILE = join(CONFIG_DIR, "secrets.json");

export class SecretStore {
  private file: Record<string, string> = {};

  constructor() {
    if (existsSync(FILE)) {
      const mode = statSync(FILE).mode & 0o077;
      if (mode !== 0) chmodSync(FILE, 0o600);
      this.file = JSON.parse(readFileSync(FILE, "utf8")) as Record<string, string>;
    }
  }

  get(name: SecretName): string | undefined {
    return process.env[name] || this.file[name] || undefined;
  }

  /** Per-project values the runner generated itself (e.g. a Supabase DB password). */
  getProjectValue(key: string): string | undefined {
    return this.file[key];
  }

  require(name: SecretName, why: string): string {
    const v = this.get(name);
    if (!v) throw new MissingSecretError(name, why);
    return v;
  }

  set(name: string, value: string): void {
    mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    this.file[name] = value;
    writeFileSync(FILE, JSON.stringify(this.file, null, 2), { mode: 0o600 });
  }

  /** Every secret value we know, for log redaction. */
  values(): string[] {
    const all = new Set<string>();
    for (const n of SECRET_NAMES) {
      const v = this.get(n);
      if (v && v.length >= 8 && !n.endsWith("_PATH") && !n.endsWith("_ID") && n !== "SUPABASE_REGION") all.add(v);
    }
    for (const v of Object.values(this.file)) if (v.length >= 12) all.add(v);
    return [...all];
  }
}

export class MissingSecretError extends Error {
  constructor(
    public readonly secret: string,
    why: string,
  ) {
    super(`Missing ${secret} (${why}). Set it with: pnpm autoship secret set ${secret}`);
  }
}

/** process.env without any credential, plus `extra`. Used for every child process. */
export function childEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of STRIP_FROM_CHILD_ENV) delete env[k];
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) env[k] = v;
  return env;
}
