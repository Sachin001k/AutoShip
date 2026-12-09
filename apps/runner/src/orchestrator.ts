import { randomUUID } from "node:crypto";
import {
  afterGate,
  afterStage,
  isStage,
  isTerminal,
  stageApplies,
  STAGES,
  type Gate,
  type Job,
  type JobStatus,
  type StageName,
  type StageRun,
} from "@autoship/core";
import { projectPaths } from "./config.ts";
import type { GateAsker } from "./gates.ts";
import type { LogStreamer } from "./log.ts";
import type { SecretStore } from "./secrets.ts";
import { sleep } from "./shell.ts";
import type { JobStore } from "./store.ts";
import type { StageContext, StageExecutor } from "./stages/types.ts";

export interface OrchestratorDeps {
  store: JobStore;
  secrets: SecretStore;
  log: LogStreamer;
  executors: Record<StageName, StageExecutor>;
  askGate: GateAsker;
  /** Wait for a usage-limit reset (injectable for tests). */
  wait?: (until: Date, log: LogStreamer) => Promise<void>;
}

/**
 * Design doc § Runner internals: looks up the job's state, picks the StageExecutor,
 * runs it, records the transition. Only the orchestrator moves a job forward.
 * Returns when the job is terminal or waiting on a gate nobody answered.
 */
export class Orchestrator {
  constructor(private readonly d: OrchestratorDeps) {}

  async run(job: Job): Promise<Job> {
    const { store, log } = this.d;
    while (!isTerminal(job.status)) {
      const s = job.status;

      if (s === "QUEUED") {
        store.transition(job, STAGES[0], "started");
      } else if (s === "AWAIT_DESIGN_APPROVAL" || s === "AWAIT_DEPLOY_APPROVAL") {
        const gate: Gate = s === "AWAIT_DESIGN_APPROVAL" ? "design" : "deploy";
        log.setStage(`GATE_${gate.toUpperCase()}`);
        const d = await this.d.askGate(job, gate);
        if (!d) {
          log.info("Waiting for your decision.");
          return job;
        }
        this.decide(job, gate, d.decision, d.comment);
      } else if (s === "PAUSED_LIMIT") {
        const until = new Date(job.pausedUntil ?? Date.now());
        log.setStage("PAUSED");
        await (this.d.wait ?? waitUntil)(until, log);
        store.transition(job, job.resumeStatus ?? "QUEUED", "usage window reset");
      } else if (isStage(s)) {
        await this.runStage(job, s);
      } else {
        throw new Error(`Unhandled status ${s}`);
      }
    }
    log.setStage(job.status);
    return job;
  }

  /** Record a gate decision (from the terminal or `autoship approve|changes`). */
  decide(job: Job, gate: Gate, decision: "approved" | "changes_requested", comment: string): void {
    job.approvals.push({ gate, decision, comment, decidedAt: new Date().toISOString() });
    if (decision === "changes_requested") job.feedback = `Operator feedback at the ${gate} gate:\n${comment}`;
    else job.feedback = undefined;
    this.d.store.transition(job, afterGate(gate, decision, job.project), `${gate} ${decision}${comment ? `: ${comment}` : ""}`);
  }

  private async runStage(job: Job, name: StageName): Promise<void> {
    const { store, log, secrets } = this.d;
    log.setStage(name);
    if (!stageApplies(name, job.project)) {
      store.transition(job, afterStage(name, job.project), `${name} not applicable`);
      return;
    }

    const previous = job.stages.filter((r) => r.name === name).at(-1);
    const resumeSessionId = previous?.status === "paused_limit" ? previous.claudeSessionId : undefined;
    const runRec: StageRun = {
      id: randomUUID(),
      name,
      status: "running",
      attempt: (previous?.attempt ?? 0) + 1,
      startedAt: new Date().toISOString(),
      ...(resumeSessionId ? { claudeSessionId: resumeSessionId } : {}),
    };
    job.stages.push(runRec);
    store.save(job);

    const ctx: StageContext = {
      job,
      paths: projectPaths(job.project.slug),
      secrets,
      log,
      store,
      save: () => store.save(job),
      resumeSessionId,
      setSessionId: (id) => {
        runRec.claudeSessionId = id;
        store.save(job);
      },
    };

    try {
      const result = await this.d.executors[name].execute(ctx);
      runRec.endedAt = new Date().toISOString();
      if (result.kind === "limit") {
        runRec.status = "paused_limit";
        runRec.summary = `usage limit; resumes ${result.resetAt.toLocaleString()}`;
        job.resumeStatus = name;
        job.pausedUntil = result.resetAt.toISOString();
        log.warn(`Usage limit reached. Pausing until ${result.resetAt.toLocaleString()}, then resuming the same session.`);
        store.transition(job, "PAUSED_LIMIT", "usage limit");
        return;
      }
      runRec.status = "succeeded";
      runRec.summary = result.summary;
      for (const a of result.artifacts ?? []) job.artifacts.push({ ...a, stage: name });
      if (result.feedback !== undefined) job.feedback = result.feedback;
      else if (name === "BUILD" || name === "DESIGN") job.feedback = undefined;
      log.info(`✓ ${result.summary}`);
      const next: JobStatus = result.next ?? afterStage(name, job.project);
      store.transition(job, next, result.summary);
    } catch (e) {
      runRec.status = "failed";
      runRec.endedAt = new Date().toISOString();
      runRec.summary = (e as Error).message;
      job.error = (e as Error).message;
      job.resumeStatus = name;
      log.error(`${name} failed: ${(e as Error).message}`);
      store.transition(job, "FAILED", `${name}: ${(e as Error).message.slice(0, 300)}`);
    }
  }
}

async function waitUntil(until: Date, log: LogStreamer): Promise<void> {
  while (Date.now() < until.getTime()) {
    const mins = Math.ceil((until.getTime() - Date.now()) / 60000);
    log.info(`Paused for usage limit; ${mins} min left`);
    await sleep(Math.min(until.getTime() - Date.now(), 10 * 60_000));
  }
}
