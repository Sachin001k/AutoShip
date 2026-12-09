/** Smoke test: runs the real Intake agent (headless Claude Code) on a doc. Usage: tsx smoke-intake.ts <doc> */
import { JobInputSchema, type Job } from "@autoship/core";
import { projectPaths } from "../src/config.ts";
import { LogStreamer } from "../src/log.ts";
import { SecretStore } from "../src/secrets.ts";
import { JobStore } from "../src/store.ts";
import { IntakeStage } from "../src/stages/intake.ts";
import { join } from "node:path";

const doc = process.argv[2]!;
const input = JobInputSchema.parse({ studentName: "Smoke Test", repoUrl: "x/y", docPath: doc, targets: ["web", "android", "ios"] });
const job: Job = {
  id: "smoke", input, status: "INTAKE", buildRound: 0, stages: [], approvals: [], artifacts: [], events: [],
  createdAt: new Date().toISOString(),
  project: { slug: "smoke-test", studentName: "Smoke Test", repoUrl: "x/y", targets: input.targets, registrar: "manual" },
};
const secrets = new SecretStore();
const store = new JobStore();
const paths = projectPaths("smoke-test");
const log = new LogStreamer(join(paths.state, "job.log"), () => secrets.values());
log.setStage("INTAKE");
const r = await new IntakeStage().execute({
  job, paths, secrets, log, store, save: () => store.save(job), setSessionId: (id) => log.info(`session ${id}`),
});
console.log(JSON.stringify(r, null, 2));
