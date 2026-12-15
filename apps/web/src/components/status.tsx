import type { Job, JobStatus, StageName } from "@autoship/core";

const LABEL: Partial<Record<JobStatus, string>> = {
  QUEUED: "Queued",
  AWAIT_DESIGN_APPROVAL: "Waiting: design review",
  AWAIT_DEPLOY_APPROVAL: "Waiting: release approval",
  PAUSED_LIMIT: "Paused: usage limit",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  DONE: "Done",
};

export function StatusBadge({ status, running }: { status?: JobStatus; running: boolean }) {
  if (!status) return <span className={`badge ${running ? "run pulse" : "idle"}`}>{running ? "Starting…" : "No job"}</span>;
  const tone =
    status === "DONE"
      ? "ok"
      : status === "FAILED"
        ? "bad"
        : status.startsWith("AWAIT") || status === "PAUSED_LIMIT"
          ? "warn"
          : status === "CANCELLED"
            ? "idle"
            : "run";
  const text = LABEL[status] ?? `${status[0]}${status.slice(1).toLowerCase()}`;
  return <span className={`badge ${tone}${running && tone === "run" ? " pulse" : ""}`}>{text}</span>;
}

/** Mirrors packages/core state machine order (incl. the two gates). */
const STRIP: (StageName | "GATE_A" | "GATE_B")[] = [
  "INTAKE",
  "WORKSPACE",
  "DESIGN",
  "GATE_A",
  "DATABASE",
  "BUILD",
  "QA",
  "GATE_B",
  "SHIP",
  "DOMAIN",
  "MOBILE",
  "REPORT",
];

export function StageStrip({ job }: { job: Job }) {
  const hasWeb = job.input.targets.includes("web");
  const hasMobile = job.input.targets.some((t) => t !== "web");
  const current: string =
    job.status === "AWAIT_DESIGN_APPROVAL"
      ? "GATE_A"
      : job.status === "AWAIT_DEPLOY_APPROVAL"
        ? "GATE_B"
        : job.status === "PAUSED_LIMIT" || job.status === "FAILED"
          ? (job.resumeStatus ?? "")
          : job.status;
  const doneNames = new Set(job.stages.filter((s) => s.status === "succeeded").map((s) => s.name as string));
  if (job.approvals.some((a) => a.gate === "design" && a.decision === "approved")) doneNames.add("GATE_A");
  if (job.approvals.some((a) => a.gate === "deploy" && a.decision === "approved")) doneNames.add("GATE_B");

  return (
    <div className="stages">
      {STRIP.map((s) => {
        const skip = (s === "DOMAIN" && !(hasWeb && job.input.domain)) || (s === "MOBILE" && !hasMobile);
        const cls =
          s === current
            ? job.status === "FAILED"
              ? "failed"
              : "current"
            : skip
              ? "skip"
              : doneNames.has(s) || job.status === "DONE"
                ? "done"
                : "";
        const label = s === "GATE_A" ? "Gate A" : s === "GATE_B" ? "Gate B" : s[0] + s.slice(1).toLowerCase();
        return (
          <span key={s} className={`stage ${cls}`}>
            {label}
          </span>
        );
      })}
    </div>
  );
}
