import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// One .env for the whole repo (tokens, PANEL_PASSWORD, AUTOSHIP_HOME).
const rootEnv = resolve(process.cwd(), "..", "..", ".env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  transpilePackages: ["@autoship/core"],
  // The panel only runs on your machine; keep build output minimal.
  poweredByHeader: false,
};

export default config;
