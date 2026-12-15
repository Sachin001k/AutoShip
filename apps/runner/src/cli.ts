#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { isTerminal, JobInputSchema, slugify, TargetSchema, type Job } from "@autoship/core";
import { installKit } from "@autoship/agents/install-kit";
import { GoDaddyDns, HostingerDns } from "./adapters/dns.ts";
import { AUTOSHIP_HOME, projectPaths } from "./config.ts";
import { terminalGate } from "./gates.ts";
import { acquireLock, stopRunner } from "./lock.ts";
import { LogStreamer } from "./log.ts";
import { Orchestrator } from "./orchestrator.ts";
import { SECRET_NAMES, SecretStore } from "./secrets.ts";
import { run } from "./shell.ts";
import { defaultExecutors } from "./stages/index.ts";
import { JobStore } from "./store.ts";

const HELP = `AutoShip runner — project doc → live web app and/or Android + iOS apps

Usage: pnpm autoship <command> [options]

  run       --doc <file> --student "<name>" --repo <owner/name|url>
            [--targets web,android,ios] [--domain example.com]
            [--registrar hostinger|godaddy|manual] [--prompt "<notes>"] [--submit]
  resume    <student-slug>             continue a paused / waiting job
  status    [student-slug]             show jobs
  approve   <student-slug> [comment]   approve the gate the job waits at
  changes   <student-slug> "<comment>" request changes at the current gate
  retry     <student-slug>             re-run the stage that failed
  cancel    <student-slug>
  doctor                               check logins and tokens
  secret    set <NAME> [value]         store a token in ~/.autoship/secrets.json
  kit       <repo-path>                Phase 0: install agents + slash commands into a repo

Projects live in ${AUTOSHIP_HOME} (override with AUTOSHIP_HOME).`;

const store = new JobStore();
const secrets = new SecretStore();

function logFor(slug: string): LogStreamer {
  return new LogStreamer(join(projectPaths(slug).state, "job.log"), () => secrets.values());
}

function orchestrator(slug: string) {
  return new Orchestrator({ store, secrets, log: logFor(slug), executors: defaultExecutors(), askGate: terminalGate });
}

function mustLatest(slug: string | undefined): Job {
  if (!slug) throw new Error("Give the student slug (see: pnpm autoship status)");
  const job = store.latest(slug);
  if (!job) throw new Error(`No job for "${slug}" in ${AUTOSHIP_HOME}`);
  return job;
}

async function drive(job: Job): Promise<void> {
  acquireLock(job.project.slug);
  const done = await orchestrator(job.project.slug).run(job);
  printJob(done);
  if (done.status === "FAILED") process.exitCode = 1;
}

function printJob(job: Job): void {
  const icon = job.status === "DONE" ? "✅" : job.status === "FAILED" ? "❌" : job.status.startsWith("AWAIT") ? "⏸ " : "•";
  console.log(`\n${icon} ${job.project.slug}  ${job.status}  (job ${job.id}, targets ${job.input.targets.join(",")})`);
  for (const s of job.stages.slice(-12)) console.log(`   ${s.name.padEnd(9)} ${s.status.padEnd(12)} ${s.summary ?? ""}`);
  if (job.error && job.status === "FAILED") console.log(`   error: ${job.error.split("\n")[0]}`);
  const urls = job.artifacts.filter((a) => ["web_url", "android_build", "ios_build", "report"].includes(a.kind));
  for (const a of urls) console.log(`   ${a.kind.padEnd(13)} ${a.location}`);
}

async function cmdRun(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      doc: { type: "string" },
      student: { type: "string" },
      repo: { type: "string" },
      targets: { type: "string", default: "web" },
      domain: { type: "string" },
      registrar: { type: "string", default: "manual" },
      prompt: { type: "string", default: "" },
      submit: { type: "boolean", default: false },
    },
  });
  const input = JobInputSchema.parse({
    studentName: values.student,
    repoUrl: values.repo,
    docPath: values.doc && resolve(values.doc),
    prompt: values.prompt,
    targets: values.targets!.split(",").map((t) => TargetSchema.parse(t.trim())),
    domain: values.domain,
    registrar: values.registrar,
    submitToStores: values.submit,
  });
  if (!existsSync(input.docPath)) throw new Error(`Document not found: ${input.docPath}`);
  if (input.domain && !input.targets.includes("web")) throw new Error("--domain needs the web target");

  const slug = slugify(input.studentName);
  const existing = store.latest(slug);
  if (existing && !isTerminal(existing.status)) {
    throw new Error(`${slug} already has an open job (${existing.status}). Use: pnpm autoship resume ${slug}  or  cancel ${slug}`);
  }
  mkdirSync(projectPaths(slug).root, { recursive: true });
  const job: Job = {
    id: randomUUID().slice(0, 8),
    project: {
      slug,
      studentName: input.studentName,
      repoUrl: input.repoUrl,
      targets: input.targets,
      domain: input.domain,
      registrar: input.registrar,
      // A new job for the same student reuses their Supabase / Vercel projects.
      ...(existing
        ? {
            supabaseProjectRef: existing.project.supabaseProjectRef,
            vercelProjectId: existing.project.vercelProjectId,
          }
        : {}),
    },
    input,
    status: "QUEUED",
    buildRound: 0,
    stages: [],
    approvals: [],
    artifacts: [],
    events: [],
    createdAt: new Date().toISOString(),
  };
  store.save(job);
  console.log(`Job ${job.id} for ${slug} → ${input.targets.join(", ")}. Log: ${join(projectPaths(slug).state, "job.log")}`);
  await drive(job);
}

async function cmdGate(slug: string | undefined, decision: "approved" | "changes_requested", comment: string): Promise<void> {
  const job = mustLatest(slug);
  const gate = job.status === "AWAIT_DESIGN_APPROVAL" ? "design" : job.status === "AWAIT_DEPLOY_APPROVAL" ? "deploy" : undefined;
  if (!gate) throw new Error(`${job.project.slug} is not waiting at a gate (status ${job.status})`);
  if (decision === "changes_requested" && !comment) throw new Error("Say what should change");
  acquireLock(job.project.slug); // before recording the decision, so a busy runner is never raced
  orchestrator(job.project.slug).decide(job, gate, decision, comment);
  await drive(job);
}

async function cmdDoctor(): Promise<void> {
  const check = async (label: string, fn: () => Promise<string>) => {
    try {
      console.log(`  ${label.padEnd(26)} ${await fn()}`);
    } catch (e) {
      console.log(`  ${label.padEnd(26)} ✗ ${(e as Error).message.split("\n")[0]}`);
    }
  };
  const ok = async (cmd: string, args: string[], env: Record<string, string | undefined> = {}) => {
    const r = await run(cmd, args, { env });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() ?? `exit ${r.code}`);
    return `✓ ${r.stdout.trim().split("\n")[0]?.slice(0, 60) ?? ""}`;
  };
  console.log("Logins and tokens:");
  await check("Claude Code (plan login)", async () => {
    if (process.env.ANTHROPIC_API_KEY) console.log("    note: ANTHROPIC_API_KEY is set; the runner strips it so jobs use your plan");
    const r = await run("claude", ["auth", "status"]);
    const s = JSON.parse(r.stdout || "{}") as { loggedIn?: boolean; authMethod?: string };
    if (!s.loggedIn) throw new Error("not signed in: run `claude` and log in with your plan");
    if (s.authMethod !== "claude.ai") throw new Error(`signed in via ${s.authMethod}; sign in with your Claude plan instead`);
    return "✓ signed in with your Claude plan";
  });
  await check("GitHub (gh)", () => ok("gh", ["auth", "status", "--active"], { GH_TOKEN: process.env.GH_TOKEN }));
  await check("Supabase token", async () => {
    secrets.require("SUPABASE_ACCESS_TOKEN", "Supabase");
    secrets.require("SUPABASE_ORG_ID", "Supabase");
    const res = await fetch("https://api.supabase.com/v1/projects", {
      headers: { Authorization: `Bearer ${secrets.get("SUPABASE_ACCESS_TOKEN")}` },
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const list = (await res.json()) as { status: string }[];
    return `✓ ${list.filter((p) => p.status === "ACTIVE_HEALTHY").length} active projects (free tier allows 2)`;
  });
  await check("Vercel token", async () => {
    const res = await fetch("https://api.vercel.com/v2/user", {
      headers: { Authorization: `Bearer ${secrets.require("VERCEL_TOKEN", "Vercel")}` },
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const u = (await res.json()) as { user: { username: string } };
    return `✓ ${u.user.username}`;
  });
  await check("Expo / EAS (Android+iOS)", () =>
    ok("npx", ["--yes", "eas-cli@latest", "whoami"], { EXPO_TOKEN: secrets.require("EXPO_TOKEN", "EAS") }),
  );
  await check("Apple ASC key (iOS)", async () => {
    const p = secrets.require("EXPO_ASC_API_KEY_PATH", "iOS credentials/TestFlight");
    secrets.require("EXPO_ASC_KEY_ID", "iOS");
    secrets.require("EXPO_ASC_ISSUER_ID", "iOS");
    return existsSync(p) ? "✓ key file present" : `✗ ${p} not found`;
  });
  await check("Google Play key (Android)", async () => {
    const p = secrets.require("GOOGLE_SERVICE_ACCOUNT_KEY_PATH", "Play Console submit");
    return existsSync(p) ? "✓ key file present" : `✗ ${p} not found`;
  });
  const log = new LogStreamer(join(AUTOSHIP_HOME, ".doctor.log"), () => secrets.values(), true);
  await check("Hostinger DNS", async () => `${await new HostingerDns(secrets, log).test()}`);
  await check("GoDaddy DNS", async () => `${await new GoDaddyDns(secrets, log).test()}`);
  console.log("\nOnly the services your targets use need to pass: web → Vercel; android/ios → Expo (+ Apple/Google for store upload).");
}

async function cmdSecret(argv: string[]): Promise<void> {
  const [sub, name, value] = argv;
  if (sub !== "set" || !name) {
    console.log(`Usage: pnpm autoship secret set <NAME> [value]\nNames: ${SECRET_NAMES.join(", ")}`);
    return;
  }
  if (!(SECRET_NAMES as readonly string[]).includes(name)) throw new Error(`Unknown secret ${name}`);
  let v = value;
  if (!v) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    v = (await rl.question(`${name}: `)).trim();
    rl.close();
  }
  if (!v) throw new Error("Empty value");
  secrets.set(name, v);
  console.log(`Saved ${name} to ~/.autoship/secrets.json (chmod 600)`);
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "run":
      return cmdRun(rest);
    case "resume": {
      const job = mustLatest(rest[0]);
      if (job.status === "FAILED") throw new Error("The job failed; use: pnpm autoship retry " + job.project.slug);
      return drive(job);
    }
    case "retry": {
      const job = mustLatest(rest[0]);
      if (job.status !== "FAILED" || !job.resumeStatus) throw new Error(`Nothing to retry (status ${job.status})`);
      store.transition(job, job.resumeStatus, "retry");
      job.error = undefined;
      return drive(job);
    }
    case "status": {
      const jobs = rest[0] ? [mustLatest(rest[0])] : store.all();
      if (!jobs.length) console.log(`No jobs yet in ${AUTOSHIP_HOME}`);
      jobs.forEach(printJob);
      return;
    }
    case "approve":
      return cmdGate(rest[0], "approved", rest.slice(1).join(" "));
    case "changes":
      return cmdGate(rest[0], "changes_requested", rest.slice(1).join(" "));
    case "cancel": {
      if (rest[0] && (await stopRunner(rest[0]))) console.log("Stopped the running runner.");
      const job = mustLatest(rest[0]); // reload after the runner stopped
      store.transition(job, "CANCELLED", "cancelled by you");
      return printJob(job);
    }
    case "doctor":
      return cmdDoctor();
    case "secret":
      return cmdSecret(rest);
    case "kit": {
      if (!rest[0]) throw new Error("usage: pnpm autoship kit <repo-path>");
      for (const f of installKit(rest[0])) console.log("wrote", f);
      return;
    }
    default:
      console.log(HELP);
  }
}

main().catch((e: Error) => {
  console.error(`\x1b[31m${e.message}\x1b[0m`);
  process.exit(1);
});
