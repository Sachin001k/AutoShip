"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { Job } from "@autoship/core";
import { StageStrip, StatusBadge } from "@/components/status";

interface Row {
  slug: string;
  job?: Job;
  running: boolean;
  updatedAt: number;
}

export default function JobsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const router = useRouter();

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/jobs")
        .then((r) => r.json())
        .then((d: Row[]) => alive && setRows(d))
        .catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <>
      <h1>Jobs</h1>
      <p className="sub">One job per student project. Approve the design and the release when a job waits for you.</p>
      <div className="grid">
        <div className="card">
          {rows === null ? (
            <p className="muted">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="muted">No jobs yet. Start one with the form.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Status</th>
                  <th>Targets</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.slug}>
                    <td>
                      <Link href={`/jobs/${r.slug}`}>
                        <strong>{r.job?.project.studentName ?? r.slug}</strong>
                      </Link>
                      {r.job && <StageStrip job={r.job} />}
                    </td>
                    <td>
                      <StatusBadge status={r.job?.status} running={r.running} />
                      {r.job?.status === "FAILED" && <div className="small muted">{r.job.error?.split("\n")[0]?.slice(0, 90)}</div>}
                    </td>
                    <td className="small">{r.job?.input.targets.join(", ") ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <NewJob onCreated={(slug) => router.push(`/jobs/${slug}`)} />
      </div>
    </>
  );
}

function NewJob({ onCreated }: { onCreated: (slug: string) => void }) {
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [web, setWeb] = useState(true);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setErrors([]);
    try {
      const res = await fetch("/api/jobs", { method: "POST", body: new FormData(e.currentTarget) });
      const d = (await res.json()) as { slug?: string; errors?: string[] };
      if (!res.ok || !d.slug) setErrors(d.errors ?? ["Could not start the job"]);
      else onCreated(d.slug);
    } catch {
      setErrors(["Could not reach the panel server"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>New job</h2>
      <label htmlFor="student">Student name</label>
      <input id="student" name="student" type="text" placeholder="Priya Sharma" required />
      <label htmlFor="repo">GitHub repo</label>
      <input id="repo" name="repo" type="text" placeholder="yourname/priya-library" required />
      <label htmlFor="doc">Project document</label>
      <input id="doc" name="doc" type="file" accept=".pdf,.doc,.docx,.md,.txt,.rtf,.odt" required />
      <label>Build for</label>
      <label className="inline">
        <input type="checkbox" name="targets" value="web" checked={web} onChange={(e) => setWeb(e.target.checked)} /> Website
      </label>
      <label className="inline">
        <input type="checkbox" name="targets" value="android" /> Android
      </label>
      <label className="inline">
        <input type="checkbox" name="targets" value="ios" /> iOS
      </label>
      {web && (
        <>
          <label htmlFor="domain">Custom domain (optional)</label>
          <input id="domain" name="domain" type="text" placeholder="priyalibrary.in" />
          <label htmlFor="registrar">Domain registrar</label>
          <select id="registrar" name="registrar" defaultValue="manual">
            <option value="manual">I'll add DNS records myself</option>
            <option value="hostinger">Hostinger</option>
            <option value="godaddy">GoDaddy</option>
          </select>
        </>
      )}
      <label htmlFor="prompt">Notes for the agents (optional)</label>
      <textarea id="prompt" name="prompt" placeholder="Stack hints, things the doc doesn't say…" />
      <label className="inline">
        <input type="checkbox" name="submit" /> Upload mobile builds to Play internal testing / TestFlight
      </label>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="primary" disabled={busy}>
          {busy ? "Starting…" : "Start job"}
        </button>
      </div>
      {errors.length > 0 && (
        <ul className="errors">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </form>
  );
}
