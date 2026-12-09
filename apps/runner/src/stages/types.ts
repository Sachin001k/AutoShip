import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ManifestSchema, type Artifact, type Job, type JobStatus, type Manifest, type StageName } from "@autoship/core";
import { PROFILES, systemPrompt, type AgentName } from "@autoship/agents";
import { runClaude, type SessionResult } from "../claude-session.ts";
import type { projectPaths } from "../config.ts";
import type { LogStreamer } from "../log.ts";
import type { SecretStore } from "../secrets.ts";
import type { JobStore } from "../store.ts";

export interface StageContext {
  job: Job;
  paths: ReturnType<typeof projectPaths>;
  secrets: SecretStore;
  log: LogStreamer;
  store: JobStore;
  /** Persist job changes (project refs, artifacts) mid-stage. */
  save(): void;
  /** Session id from an earlier run of this stage that hit a usage limit. */
  resumeSessionId?: string;
  /** Record the live Claude session id on the current stage run. */
  setSessionId(id: string): void;
}

export type StageResult =
  | {
      kind: "done";
      summary: string;
      artifacts?: Omit<Artifact, "stage">[];
      /** Override the default next status (e.g. QA failure → BUILD). */
      next?: JobStatus;
      feedback?: string;
    }
  | { kind: "limit"; resetAt: Date };

/** Design doc § Class diagram: StageExecutor. */
export interface StageExecutor {
  readonly name: StageName;
  execute(ctx: StageContext): Promise<StageResult>;
}

export class StageFailure extends Error {}

/** Run one Claude agent for a stage; resumes the paused session if there is one. */
export async function runAgent(
  ctx: StageContext,
  agent: AgentName,
  cwd: string,
  prompt: string,
  env: Record<string, string> = {},
): Promise<SessionResult> {
  const profile = PROFILES[agent];
  const resume = ctx.resumeSessionId;
  ctx.log.info(resume ? `Resuming ${agent} agent session ${resume}` : `Starting ${agent} agent`);
  const res = await runClaude({
    cwd,
    profile,
    systemPrompt: systemPrompt(agent),
    prompt: resume ? "Continue the task from where you stopped. Finish every required output." : prompt,
    resumeSessionId: resume,
    env,
    log: ctx.log,
    onSessionId: (id) => ctx.setSessionId(id),
  });
  if (res.status === "error") throw new StageFailure(`${agent} agent failed: ${res.resultText.slice(0, 1500)}`);
  if (res.status === "ok") {
    const missing = profile.requiredOutputs.filter((f) => !existsSync(join(cwd, f)));
    if (missing.length) throw new StageFailure(`${agent} agent finished without writing: ${missing.join(", ")}`);
    ctx.log.info(`${agent} agent done (${res.turns ?? "?"} turns)`);
  }
  return res;
}

export function readManifest(repoDir: string): Manifest {
  const file = join(repoDir, "autoship.json");
  if (!existsSync(file)) throw new StageFailure("autoship.json is missing; re-run DESIGN");
  return ManifestSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/** Feedback text for an agent prompt, or empty. */
export function feedbackBlock(job: Job): string {
  return job.feedback ? `\n\n## Feedback to address first\n${job.feedback}\n` : "";
}
