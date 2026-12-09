import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Design doc § Class diagram: AgentProfile is data, not code. */
export interface AgentProfile {
  name: AgentName;
  description: string;
  /** Claude Code tool rules passed to --allowedTools. Anything else is denied (dontAsk mode). */
  allowedTools: string[];
  /** Optional model alias for this agent; omit to use your Claude Code default. */
  model?: string;
  /** File the agent must produce, checked by the runner after the session. */
  requiredOutputs: string[];
}

export type AgentName = "intake" | "architect" | "database" | "builder" | "qa";

const READ = ["Read", "Glob", "Grep"];
const WRITE = ["Write", "Edit", "MultiEdit", "TodoWrite"];
const NODE_BASH = ["Bash(npm:*)", "Bash(npx:*)", "Bash(node:*)", "Bash(ls:*)", "Bash(cat:*)", "Bash(mkdir:*)"];
const GIT_BASH = ["Bash(git add:*)", "Bash(git commit:*)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)"];

export const PROFILES: Record<AgentName, AgentProfile> = {
  intake: {
    name: "intake",
    description: "Turns a student's project document into spec.json (screens, entities, features, acceptance criteria).",
    allowedTools: [...READ, "Write"],
    requiredOutputs: ["spec.json"],
  },
  architect: {
    name: "architect",
    description: "Writes HLD, LLD, class diagram, DB schema and autoship.json from autoship/spec.json.",
    allowedTools: [...READ, ...WRITE],
    requiredOutputs: ["docs/HLD.md", "docs/LLD.md", "docs/class-diagram.md", "docs/db-schema.sql", "autoship.json"],
  },
  database: {
    name: "database",
    description: "Turns docs/db-schema.sql into Supabase migrations and seed data (files only).",
    allowedTools: [...READ, ...WRITE, "Bash(npx supabase init:*)", "Bash(ls:*)", "Bash(mkdir:*)"],
    requiredOutputs: ["supabase/migrations"],
  },
  builder: {
    name: "builder",
    description: "Builds the web (Next.js) and/or mobile (Expo) app feature by feature, committing each.",
    allowedTools: [...READ, ...WRITE, ...NODE_BASH, ...GIT_BASH, "Bash(pnpm:*)", "Task"],
    requiredOutputs: [],
  },
  qa: {
    name: "qa",
    description: "Runs the app and checks every acceptance criterion with Playwright; writes qa/qa-report.md and qa/qa-result.json.",
    allowedTools: [
      ...READ,
      ...WRITE,
      ...NODE_BASH,
      ...GIT_BASH,
      "Bash(curl:*)",
      "Bash(sleep:*)",
      "Bash(kill:*)",
      "Bash(lsof:*)",
      "Bash(pkill:*)",
    ],
    requiredOutputs: ["qa/qa-report.md", "qa/qa-result.json"],
  },
};

const PROMPTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "prompts");

/** System prompt text for an agent: its own prompt + the shared rules. Read fresh each run so edits apply without restarts. */
export function systemPrompt(name: AgentName): string {
  const own = readFileSync(join(PROMPTS_DIR, `${name}.md`), "utf8");
  const shared = readFileSync(join(PROMPTS_DIR, "_shared.md"), "utf8");
  return `${own}\n\n${shared}`;
}

export { PROMPTS_DIR };
