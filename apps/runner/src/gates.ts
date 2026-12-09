import { createInterface } from "node:readline/promises";
import type { Gate, Job } from "@autoship/core";

export interface GateDecision {
  decision: "approved" | "changes_requested";
  comment: string;
}

/** Asks for a gate decision. Returns undefined when nobody can answer (no TTY): the job waits. */
export type GateAsker = (job: Job, gate: Gate) => Promise<GateDecision | undefined>;

function gateSummary(job: Job, gate: Gate): string {
  const pick = (...kinds: string[]) => job.artifacts.filter((a) => kinds.includes(a.kind)).map((a) => `    ${a.location}`);
  if (gate === "design") {
    return [
      "Gate A — design review. Read these, then approve or request changes:",
      ...pick("spec", "hld", "lld", "class_diagram", "schema", "manifest"),
    ].join("\n");
  }
  const qa = job.stages.filter((s) => s.name === "QA").at(-1);
  return [
    `Gate B — production release. QA: ${qa?.summary ?? "n/a"}`,
    ...pick("qa_report"),
    `  Approving merges to main${job.input.targets.includes("web") ? ", deploys to Vercel production" : ""}${
      job.input.targets.some((t) => t !== "web") ? ", and builds the Android/iOS apps on EAS" : ""
    }${job.input.submitToStores ? " and submits them to the stores" : ""}.`,
  ].join("\n");
}

export const terminalGate: GateAsker = async (job, gate) => {
  console.log(`\n\x1b[1m${gateSummary(job, gate)}\x1b[0m\n`);
  if (!process.stdin.isTTY) {
    console.log(
      `No terminal attached. Decide later with:\n  pnpm autoship approve ${job.project.slug}\n  pnpm autoship changes ${job.project.slug} "what to change"`,
    );
    return undefined;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const a = (await rl.question("[a]pprove · [c]hanges · [l]ater > ")).trim().toLowerCase();
      if (a === "a" || a === "approve") return { decision: "approved", comment: "" };
      if (a === "l" || a === "later") return undefined;
      if (a === "c" || a === "changes") {
        const comment = (await rl.question("What should change? > ")).trim();
        if (comment) return { decision: "changes_requested", comment };
      }
    }
  } finally {
    rl.close();
  }
};
