import type { JobInput, Target } from "./schemas.ts";
import type { Gate, JobStatus, StageName } from "./state-machine.ts";

export type StageStatus = "running" | "succeeded" | "failed" | "paused_limit" | "skipped";

export interface StageRun {
  id: string;
  name: StageName;
  status: StageStatus;
  attempt: number;
  claudeSessionId?: string;
  startedAt: string;
  endedAt?: string;
  summary?: string;
}

export interface Approval {
  gate: Gate;
  decision: "approved" | "changes_requested";
  comment: string;
  decidedAt: string;
}

export type ArtifactKind =
  | "spec"
  | "hld"
  | "lld"
  | "class_diagram"
  | "schema"
  | "manifest"
  | "qa_report"
  | "screenshot"
  | "web_url"
  | "android_build"
  | "ios_build"
  | "report";

export interface Artifact {
  kind: ArtifactKind;
  /** Local path or URL. */
  location: string;
  stage: StageName;
}

export interface JobEvent {
  from: JobStatus;
  to: JobStatus;
  reason: string;
  at: string;
}

/** Everything the platform knows about one student project. */
export interface Project {
  slug: string;
  studentName: string;
  repoUrl: string;
  targets: Target[];
  domain?: string | undefined;
  registrar: JobInput["registrar"];
  supabaseProjectRef?: string;
  vercelProjectId?: string;
  easProjectId?: string;
}

export interface Job {
  id: string;
  project: Project;
  input: JobInput;
  status: JobStatus;
  /** Status to return to after PAUSED_LIMIT. */
  resumeStatus?: JobStatus;
  pausedUntil?: string;
  buildRound: number;
  /** Feedback carried into the next DESIGN/BUILD run (gate comments, QA failures). */
  feedback?: string;
  stages: StageRun[];
  approvals: Approval[];
  artifacts: Artifact[];
  events: JobEvent[];
  createdAt: string;
  finishedAt?: string;
  error?: string;
}
