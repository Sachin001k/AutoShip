import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Isolate all state before any runner module reads config.
const home = mkdtempSync(join(tmpdir(), "autoship-test-"));
process.env.AUTOSHIP_HOME = join(home, "projects");
process.env.AUTOSHIP_CONFIG_DIR = join(home, "config");

const core = await import("@autoship/core");
const { Orchestrator } = await import("./orchestrator.ts");
const { JobStore } = await import("./store.ts");
const { SecretStore, childEnv } = await import("./secrets.ts");
const { LogStreamer } = await import("./log.ts");
const { parseReset, buildArgs } = await import("./claude-session.ts");
const { PROFILES } = await import("@autoship/agents");
const { installKit } = await import("@autoship/agents/install-kit");

type Job = import("@autoship/core").Job;
type StageName = import("@autoship/core").StageName;
type StageExecutor = import("./stages/types.ts").StageExecutor;
type StageResult = import("./stages/types.ts").StageResult;

function makeJob(targets: Job["input"]["targets"], domain?: string): Job {
  const input = core.JobInputSchema.parse({ studentName: "Test Student", repoUrl: "me/test", docPath: "/x.pdf", targets, domain });
  return {
    id: Math.random().toString(36).slice(2, 10),
    project: { slug: "test-student", studentName: "Test Student", repoUrl: "me/test", targets, domain, registrar: "manual" },
    input,
    status: "QUEUED",
    buildRound: 0,
    stages: [],
    approvals: [],
    artifacts: [],
    events: [],
    createdAt: new Date().toISOString(),
  };
}

/** Fake executors: record calls; QA fails on round 1; BUILD hits a usage limit once. */
function fakes(calls: string[], opts: { limitOnce?: boolean } = {}) {
  let limited = false;
  const ex = {} as Record<StageName, StageExecutor>;
  for (const name of core.STAGES) {
    ex[name] = {
      name,
      async execute(ctx): Promise<StageResult> {
        calls.push(ctx.resumeSessionId ? `${name}(resume ${ctx.resumeSessionId})` : name);
        if (name === "BUILD") {
          if (!ctx.resumeSessionId) ctx.job.buildRound += 1;
          if (opts.limitOnce && !limited) {
            limited = true;
            ctx.setSessionId("sess-1");
            return { kind: "limit", resetAt: new Date(Date.now() + 1000) };
          }
        }
        if (name === "QA" && ctx.job.buildRound === 1) {
          return { kind: "done", summary: "1 fail", next: "BUILD", feedback: "AC1 failed" };
        }
        if (name === "SHIP") return { kind: "done", summary: "shipped", artifacts: [{ kind: "web_url", location: "https://x.vercel.app" }] };
        return { kind: "done", summary: `${name} ok` };
      },
    };
  }
  return ex;
}

const quietLog = () => new LogStreamer(join(home, "test.log"), () => [], true);

test("state machine skips DOMAIN without a domain and MOBILE without mobile targets", () => {
  assert.equal(core.nextStage("SHIP", { targets: ["web"] }), "REPORT");
  assert.equal(core.nextStage("SHIP", { targets: ["web"], domain: "a.com" }), "DOMAIN");
  assert.equal(core.nextStage("SHIP", { targets: ["android", "ios"] }), "MOBILE");
  assert.equal(core.afterStage("DESIGN", { targets: ["web"] }), "AWAIT_DESIGN_APPROVAL");
  assert.equal(core.afterGate("deploy", "approved", { targets: ["ios"] }), "SHIP");
  assert.equal(core.afterGate("design", "changes_requested", { targets: ["web"] }), "DESIGN");
});

test("full run: web + android + ios with domain, QA retry, both gates, usage-limit resume", async () => {
  const calls: string[] = [];
  const gates: string[] = [];
  let waited = 0;
  const store = new JobStore();
  const o = new Orchestrator({
    store,
    secrets: new SecretStore(),
    log: quietLog(),
    executors: fakes(calls, { limitOnce: true }),
    askGate: async (_job, gate) => {
      gates.push(gate);
      // Request changes once at the design gate, then approve everything.
      return gate === "design" && gates.length === 1
        ? { decision: "changes_requested", comment: "add a dark mode" }
        : { decision: "approved", comment: "" };
    },
    wait: async () => {
      waited++;
    },
  });
  const job = await o.run(makeJob(["web", "android", "ios"], "student.example.com"));

  assert.equal(job.status, "DONE");
  assert.deepEqual(gates, ["design", "design", "deploy"]);
  assert.equal(waited, 1);
  assert.deepEqual(calls, [
    "INTAKE",
    "WORKSPACE",
    "DESIGN",
    "DESIGN", // after changes requested
    "DATABASE",
    "BUILD", // hits limit
    "BUILD(resume sess-1)",
    "QA", // round 1 fails → back to BUILD
    "BUILD",
    "QA",
    "SHIP",
    "DOMAIN",
    "MOBILE",
    "REPORT",
  ]);
  assert.equal(job.buildRound, 2);
  assert.ok(job.events.some((e) => e.to === "PAUSED_LIMIT"));
  assert.equal(job.approvals.length, 3);
  // persisted
  const saved = store.load("test-student", job.id);
  assert.equal(saved.status, "DONE");
});

test("mobile-only job skips DOMAIN; web-only skips MOBILE", async () => {
  for (const [targets, notExpected] of [
    [["android"], "DOMAIN"],
    [["web"], "MOBILE"],
  ] as const) {
    const calls: string[] = [];
    const o = new Orchestrator({
      store: new JobStore(),
      secrets: new SecretStore(),
      log: quietLog(),
      executors: fakes(calls),
      askGate: async () => ({ decision: "approved", comment: "" }),
    });
    const job = await o.run(makeJob([...targets]));
    assert.equal(job.status, "DONE");
    assert.ok(!calls.includes(notExpected), `${targets} should skip ${notExpected}`);
  }
});

test("unanswered gate leaves the job waiting; a failing stage fails the job with resumeStatus", async () => {
  const calls: string[] = [];
  const ex = fakes(calls);
  const o = new Orchestrator({
    store: new JobStore(),
    secrets: new SecretStore(),
    log: quietLog(),
    executors: ex,
    askGate: async () => undefined,
  });
  const job = await o.run(makeJob(["web"]));
  assert.equal(job.status, "AWAIT_DESIGN_APPROVAL");

  ex.DATABASE = { name: "DATABASE", execute: async () => { throw new Error("boom"); } };
  o.decide(job, "design", "approved", "");
  const after = await o.run(job);
  assert.equal(after.status, "FAILED");
  assert.equal(after.resumeStatus, "DATABASE");
});

test("parseReset understands epoch and clock formats", () => {
  const now = new Date("2026-12-09T10:00:00");
  assert.equal(parseReset("Claude AI usage limit reached|1765400000", now).getTime(), 1765400000 * 1000 + 60_000);
  const pm = parseReset("You've hit your limit · resets 3pm (Asia/Kolkata)", now);
  assert.equal(pm.getHours(), 15);
  assert.equal(pm.getDate(), 9);
  const am = parseReset("resets 9am", now);
  assert.equal(am.getDate(), 10); // already past today → tomorrow
});

test("Claude sessions use the plan login: no --bare, API keys stripped, tools restricted", () => {
  const args = buildArgs({
    cwd: "/tmp",
    profile: PROFILES.intake,
    systemPrompt: "sys",
    prompt: "go",
    log: quietLog(),
  });
  assert.ok(!args.includes("--bare"));
  assert.deepEqual(args.slice(args.indexOf("--permission-mode"), args.indexOf("--permission-mode") + 2), ["--permission-mode", "dontAsk"]);
  assert.ok(args.includes("--allowedTools"));
  process.env.ANTHROPIC_API_KEY = "sk-test";
  process.env.VERCEL_TOKEN = "vercel-secret";
  const env = childEnv({ FOO: "1" });
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.VERCEL_TOKEN, undefined);
  assert.equal(env.FOO, "1");
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.VERCEL_TOKEN;
});

test("log redaction masks stored secrets and token shapes", () => {
  const log = new LogStreamer(join(home, "r.log"), () => ["supersecretvalue123"], true);
  assert.equal(log.redact("token supersecretvalue123 here"), "token •••redacted••• here");
  assert.match(log.redact("sbp_abcdefghijklmnopqrstuvwxyz123456"), /sbp_•••redacted•••/);
});

test("kit installs one subagent per agent, the slash commands and CLAUDE.md", () => {
  const repo = mkdtempSync(join(tmpdir(), "autoship-kit-"));
  installKit(repo);
  for (const a of ["intake", "architect", "database", "builder", "qa"]) {
    const f = join(repo, ".claude/agents", `autoship-${a}.md`);
    assert.ok(existsSync(f), f);
    assert.match(readFileSync(f, "utf8"), new RegExp(`^---\\nname: autoship-${a}\\n`));
  }
  for (const c of ["intake", "design", "db", "build", "qa", "ship", "mobile"]) {
    assert.ok(existsSync(join(repo, ".claude/commands", `${c}.md`)), c);
  }
  assert.ok(existsSync(join(repo, "CLAUDE.md")));
  assert.doesNotMatch(readFileSync(join(repo, ".claude/agents/autoship-builder.md"), "utf8"), /tools:.*\(/);
});
