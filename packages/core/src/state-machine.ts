import type { Target } from "./schemas.ts";

/**
 * Job state machine (design doc § Job state machine), extended with a MOBILE stage
 * that builds Android/iOS binaries with EAS. Stages that do not apply to a job's
 * targets are skipped by `nextStage`, never run as no-ops.
 */
export const STAGES = [
  "INTAKE",
  "WORKSPACE",
  "DESIGN",
  "DATABASE",
  "BUILD",
  "QA",
  "SHIP",
  "DOMAIN",
  "MOBILE",
  "REPORT",
] as const;
export type StageName = (typeof STAGES)[number];

export const GATES = ["design", "deploy"] as const;
export type Gate = (typeof GATES)[number];

export type JobStatus =
  | "QUEUED"
  | StageName
  | "AWAIT_DESIGN_APPROVAL"
  | "AWAIT_DEPLOY_APPROVAL"
  | "PAUSED_LIMIT"
  | "FAILED"
  | "CANCELLED"
  | "DONE";

export const MAX_BUILD_ROUNDS = 3;

export interface StageApplicability {
  targets: Target[];
  domain?: string | undefined;
}

export function stageApplies(stage: StageName, job: StageApplicability): boolean {
  const hasWeb = job.targets.includes("web");
  const hasMobile = job.targets.includes("android") || job.targets.includes("ios");
  switch (stage) {
    case "DOMAIN":
      return hasWeb && Boolean(job.domain);
    case "MOBILE":
      return hasMobile;
    default:
      return true;
  }
}

/** Where a job goes after a stage finishes successfully (gates are inserted here). */
export function afterStage(stage: StageName, job: StageApplicability): JobStatus {
  if (stage === "DESIGN") return "AWAIT_DESIGN_APPROVAL";
  if (stage === "QA") return "AWAIT_DEPLOY_APPROVAL";
  return nextStage(stage, job);
}

/** The next applicable stage after `stage`, or DONE. */
export function nextStage(stage: StageName, job: StageApplicability): JobStatus {
  const i = STAGES.indexOf(stage);
  for (const s of STAGES.slice(i + 1)) {
    if (stageApplies(s, job)) return s;
  }
  return "DONE";
}

export function isStage(status: JobStatus): status is StageName {
  return (STAGES as readonly string[]).includes(status);
}

export function isTerminal(status: JobStatus): boolean {
  return status === "DONE" || status === "FAILED" || status === "CANCELLED";
}

/** Gate decisions → next status. */
export function afterGate(gate: Gate, decision: "approved" | "changes_requested", job: StageApplicability): JobStatus {
  if (gate === "design") return decision === "approved" ? "DATABASE" : "DESIGN";
  return decision === "approved" ? nextStage("QA", job) : "BUILD";
}
