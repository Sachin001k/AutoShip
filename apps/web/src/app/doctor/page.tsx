"use client";

import { useEffect, useState } from "react";

export default function DoctorPage() {
  const [out, setOut] = useState<string | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    setOut(null);
    fetch("/api/doctor")
      .then((r) => r.json())
      .then((d: { out: string }) => setOut(d.out))
      .catch(() => setOut("Could not reach the panel server."));
  }, [n]);

  const rows = (out ?? "")
    .split("\n")
    .map((l) => l.match(/^\s{2}(.+?)\s{2,}([✓✗])\s?(.*)$/))
    .filter((m): m is RegExpMatchArray => Boolean(m));

  return (
    <>
      <h1>Setup</h1>
      <p className="sub">
        Logins and tokens the runner uses. Put tokens in the <code>.env</code> file at the repo root (see <code>.env.example</code>), then
        check again. Only the services for your targets need a ✓: website → Supabase + Vercel; Android/iOS → Expo.
      </p>
      <div className="card">
        {out === null ? (
          <p className="muted">Checking… (about 10 seconds)</p>
        ) : rows.length ? (
          <table>
            <tbody>
              {rows.map((m) => (
                <tr key={m[1]}>
                  <td style={{ width: 230 }}>
                    <strong>{m[1]}</strong>
                  </td>
                  <td>
                    <span className={`badge ${m[2] === "✓" ? "ok" : "bad"}`}>{m[2] === "✓" ? "OK" : "Missing"}</span>
                  </td>
                  <td className="small">{m[3]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <pre className="doc">{out}</pre>
        )}
        <div className="row" style={{ marginTop: 14 }}>
          <button onClick={() => setN((x) => x + 1)} disabled={out === null}>
            Check again
          </button>
        </div>
      </div>
    </>
  );
}
