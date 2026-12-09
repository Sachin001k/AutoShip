/**
 * Phase 0 — the agent kit. Installs AutoShip's agents as Claude Code subagents and
 * slash commands into a student repo, so you can run a project by hand in VS Code:
 *
 *   pnpm kit:install /path/to/student-repo
 *
 * Generated from the same prompts the runner uses, so the two never drift.
 */
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PROFILES, systemPrompt, type AgentName } from "./index.ts";

const KIT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "kit");

/** Bash(npm:*) rules are not valid in subagent frontmatter; subagents get the base tool names. */
function subagentTools(rules: string[]): string {
  const names = new Set(rules.map((r) => r.replace(/\(.*\)$/, "")));
  return [...names].join(", ");
}

export function installKit(target: string): string[] {
  const root = resolve(target);
  const agentsDir = join(root, ".claude", "agents");
  const commandsDir = join(root, ".claude", "commands");
  mkdirSync(agentsDir, { recursive: true });
  mkdirSync(commandsDir, { recursive: true });
  const written: string[] = [];

  for (const name of Object.keys(PROFILES) as AgentName[]) {
    const p = PROFILES[name];
    const file = join(agentsDir, `autoship-${name}.md`);
    writeFileSync(
      file,
      `---\nname: autoship-${name}\ndescription: ${p.description}\ntools: ${subagentTools(p.allowedTools)}\n---\n\n${systemPrompt(name)}`,
    );
    written.push(file);
  }

  for (const f of readdirSync(join(KIT_DIR, "commands"))) {
    copyFileSync(join(KIT_DIR, "commands", f), join(commandsDir, f));
    written.push(join(commandsDir, f));
  }
  copyFileSync(join(KIT_DIR, "CLAUDE.md"), join(root, "CLAUDE.md"));
  written.push(join(root, "CLAUDE.md"));
  return written;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) {
    console.error("usage: pnpm kit:install <student-repo-path>");
    process.exit(1);
  }
  for (const f of installKit(target)) console.log("wrote", f);
}
