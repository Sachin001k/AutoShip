"use client";

import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import type { Artifact, Job } from "@autoship/core";
import { StageStrip, StatusBadge } from "@/components/status";

interface Detail {
  job: Job | null;
  running: boolean;
  log: string;
  cli: string;
}

const ARTIFACT_LABEL: Record<string, string> = {
  spec: "Spec (spec.json)",
  hld: "High-level design",
  lld: "Low-level design",
  class_diagram: "Class diagram",
  schema: "Database schema",
  manifest: "App layout (autoship.json)",
  qa_report: "QA report",
  report: "Final report",
};

export default function JobPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [d, setD] = useState<Detail | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(`/api/jobs/${slug}`)
        .then((r) => r.json())
        .then((x: Detail) => alive && setD(x))
        .catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [slug]);

  async function act(action: string, comment?: string) {
    setMsg("");
    const res = await fetch(`/api/jobs/${slug}/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, comment }),
    });
    const r = (await res.json()) as { error?: string };
    setMsg(res.ok ? "" : (r.error ?? "Action failed"));
  }

  if (!d) return <p className="muted">Loading…</p>;
  const job = d.job;

  return (
    <>
      <p className="small">
        <Link href="/">← Jobs</Link>
      </p>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h1>{job?.project.studentName ?? slug}</h1>
          <p className="sub" style={{ marginBottom: 8 }}>
            {job ? `Job ${job.id} · ${job.input.targets.join(", ")}${job.input.domain ? ` · ${job.input.domain}` : ""}` : "Starting the runner…"}
          </p>
        </div>
        <div className="row">
          <StatusBadge status={job?.status} running={d.running} />
          {d.running && <span className="small muted">runner active</span>}
        </div>
      </div>
      {job && <StageStrip job={job} />}

      <div className="grid" style={{ marginTop: 20 }}>
        <div>
          {job && (job.status === "AWAIT_DESIGN_APPROVAL" || job.status === "AWAIT_DEPLOY_APPROVAL") && !d.running && (
            <Gate job={job} onAct={act} />
          )}
          <LogView log={d.log} cli={d.cli} hasJob={Boolean(job)} />
        </div>
        <div>
          {job && <Controls job={job} running={d.running} onAct={act} />}
          {msg && <p className="errors">{msg}</p>}
          {job && <Outputs job={job} />}
          {job && <Timeline job={job} />}
        </div>
      </div>
    </>
  );
}

function Gate({ job, onAct }: { job: Job; onAct: (a: string, c?: string) => Promise<void> }) {
  const design = job.status === "AWAIT_DESIGN_APPROVAL";
  const kinds = design ? ["spec", "hld", "lld", "class_diagram", "schema", "manifest"] : ["qa_report"];
  const latest = new Map<string, Artifact>();
  for (const a of job.artifacts) if (kinds.includes(a.kind)) latest.set(a.kind, a);
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const qa = job.stages.filter((s) => s.name === "QA").at(-1);

  async function view(path: string) {
    if (open === path) return setOpen(null);
    setOpen(path);
    const r = await fetch(`/api/file?path=${encodeURIComponent(path)}`);
    setText(await r.text());
  }
  async function go(action: string) {
    setBusy(true);
    await onAct(action, action === "changes" ? comment : undefined);
    setBusy(false);
  }

  return (
    <div className="card gate" style={{ marginBottom: 16 }}>
      <h2>{design ? "Gate A: review the design" : "Gate B: approve the release"}</h2>
      {!design && (
        <p className="small">
          QA: {qa?.summary ?? "n/a"}. Approving merges to main
          {job.input.targets.includes("web") ? ", deploys the website to production" : ""}
          {job.input.targets.some((t) => t !== "web") ? ", and builds the Android/iOS apps" : ""}
          {job.input.submitToStores ? " and uploads them to the stores" : ""}.
        </p>
      )}
      <ul className="artifacts">
        {[...latest.values()].map((a) => (
          <li key={a.kind}>
            {ARTIFACT_LABEL[a.kind] ?? a.kind}
            <button type="button" onClick={() => view(a.location)}>
              {open === a.location ? "Hide" : "View"}
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <div className="card" style={{ marginBottom: 14 }}>
          <pre className="doc">{text}</pre>
        </div>
      )}
      <label htmlFor="comment">Changes to ask for</label>
      <textarea id="comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. add a returns page, use a blue theme" />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={busy} onClick={() => go("approve")}>
          Approve
        </button>
        <button disabled={busy || !comment.trim()} onClick={() => go("changes")}>
          Request changes
        </button>
      </div>
    </div>
  );
}

function Controls({ job, running, onAct }: { job: Job; running: boolean; onAct: (a: string) => Promise<void> }) {
  const terminal = ["DONE", "FAILED", "CANCELLED"].includes(job.status);
  const waiting = job.status.startsWith("AWAIT");
  return (
    <div className="card">
      <h2>Controls</h2>
      <div className="row">
        {job.status === "FAILED" && !running && (
          <button className="primary" onClick={() => onAct("retry")}>
            Retry {job.resumeStatus?.toLowerCase()}
          </button>
        )}
        {!terminal && !waiting && !running && <button onClick={() => onAct("resume")}>Resume</button>}
        {!terminal && (
          <button
            className="danger"
            onClick={() => {
              if (confirm("Cancel this job? The runner stops and the job can't be resumed.")) void onAct("cancel");
            }}
          >
            Cancel job
          </button>
        )}
      </div>
      {job.status === "PAUSED_LIMIT" && job.pausedUntil && (
        <p className="small muted">Resumes automatically at {new Date(job.pausedUntil).toLocaleString()} while the runner is active.</p>
      )}
      {job.status === "FAILED" && <pre className="doc small" style={{ marginTop: 10 }}>{job.error}</pre>}
    </div>
  );
}

function Outputs({ job }: { job: Job }) {
  const links = job.artifacts.filter((a) => ["web_url", "android_build", "ios_build"].includes(a.kind));
  return (
    <div className="card">
      <h2>Project</h2>
      <dl className="kv">
        <dt>Repo</dt>
        <dd>
          {job.project.repoUrl.startsWith("https://") ? (
            <a href={job.project.repoUrl} target="_blank" rel="noreferrer">
              {job.project.repoUrl.replace("https://github.com/", "")}
            </a>
          ) : (
            job.project.repoUrl
          )}
        </dd>
        {job.project.supabaseProjectRef && (
          <>
            <dt>Supabase</dt>
            <dd>
              <a href={`https://supabase.com/dashboard/project/${job.project.supabaseProjectRef}`} target="_blank" rel="noreferrer">
                {job.project.supabaseProjectRef}
              </a>
            </dd>
          </>
        )}
        <dt>Build round</dt>
        <dd>{job.buildRound}</dd>
      </dl>
      {links.length > 0 && (
        <div className="links" style={{ marginTop: 12 }}>
          {links.map((a) => (
            <a key={a.location} href={a.location} target="_blank" rel="noreferrer">
              {a.kind === "web_url" ? "🌐 " : a.kind === "android_build" ? "🤖 " : "📱 "}
              {a.location}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function Timeline({ job }: { job: Job }) {
  return (
    <div className="card">
      <h2>Timeline</h2>
      <table className="small">
        <tbody>
          {[...job.stages].reverse().map((s) => (
            <tr key={s.id}>
              <td style={{ width: 92 }}>
                <strong>{s.name[0] + s.name.slice(1).toLowerCase()}</strong>
                <div className="muted">{s.status.replace("_", " ")}</div>
              </td>
              <td>{s.summary?.split("\n")[0]?.slice(0, 160)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LogView({ log, cli, hasJob }: { log: string; cli: string; hasJob: boolean }) {
  const [tab, setTab] = useState<"log" | "cli">("log");
  const ref = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  const text = tab === "log" ? log : cli;

  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [text]);

  const lines = text.split("\n").filter(Boolean);
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Live log</h2>
        <div className="tabs">
          <button className={tab === "log" ? "on" : ""} onClick={() => setTab("log")}>
            Pipeline
          </button>
          <button className={tab === "cli" ? "on" : ""} onClick={() => setTab("cli")}>
            Runner output
          </button>
        </div>
      </div>
      <pre
        className="log"
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {lines.length === 0
          ? hasJob || tab === "cli"
            ? "Nothing yet…"
            : "Waiting for the runner to start. If nothing appears, check Runner output."
          : lines.map((l, i) => <LogLine key={i} line={l} />)}
      </pre>
    </div>
  );
}

function LogLine({ line }: { line: string }) {
  // "2026-12-15T06:31:45.000Z [BUILD] AGENT text"
  const m = line.match(/^(\S+) \[([^\]]+)\] (INFO|WARN|ERROR|AGENT|TOOL|DEBUG) (.*)$/);
  if (!m) return <div>{line}</div>;
  const [, ts, stage, level, text] = m;
  const cls = { INFO: "info", WARN: "warn", ERROR: "err", AGENT: "agent", TOOL: "tool", DEBUG: "tool" }[level!];
  return (
    <div className={cls}>
      <span className="tool">{new Date(ts!).toLocaleTimeString()} </span>
      <span className="tool">[{stage}] </span>
      {text}
    </div>
  );
}
