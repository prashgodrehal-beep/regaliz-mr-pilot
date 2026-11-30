"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, SKILL_LABEL } from "@/lib/client";
import type { Attempt } from "@/core/types";

interface Row { rep: string; scenarioId: string; scenarioTitle: string; rubric: string; coverage: string; attempts: number; latest: number; best: number; first: number; maxPoints: number; skills: Record<string, { sum: number; n: number; max: number }> }

export default function Progress() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [recent, setRecent] = useState<Attempt[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ rows: Row[] }>("/api/progress").then((r) => setRows(r.rows)).catch((e) => setErr(e.message));
    api<Attempt[]>("/api/attempts").then((a) => setRecent(a.slice(0, 15))).catch(() => {});
  }, []);
  const skills = ["opening", "discovery", "product", "objections", "next_step", "voice"];
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Progress</h1>
          <p className="muted">Practice scores only, not sales results. Attempts are compared only when they used the same rubric version and had the same evidence coverage.</p>
        </div>
      </div>
      {err && <div className="notice error">{err}</div>}
      {rows && rows.length === 0 && <div className="notice">No scored attempts yet. Progress appears here after reps complete practice calls.</div>}
      {rows && rows.length > 0 && (
        <div className="panel" style={{ padding: 0, overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Rep</th><th>Scenario</th><th>Comparable group</th><th>Attempts</th><th>First → latest</th>
                {skills.map((s) => <th key={s}>{SKILL_LABEL[s]}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.rep}</td>
                  <td>{r.scenarioTitle}</td>
                  <td><small>{r.rubric}<br />{r.coverage}</small></td>
                  <td>{r.attempts}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{r.first} → <strong>{r.latest}</strong> <small className="muted">/{r.maxPoints}</small></td>
                  {skills.map((s) => (
                    <td key={s}>{r.skills[s] ? `${Math.round((r.skills[s].sum / r.skills[s].n / r.skills[s].max) * 100)}%` : <span className="muted" title="Not assessed in this group">—</span>}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {recent.length > 0 && (
        <div className="panel">
          <h2>Recent attempts</h2>
          <table>
            <thead><tr><th>When</th><th>Rep</th><th>Scenario</th><th>Channel</th><th>Result</th></tr></thead>
            <tbody>
              {recent.map((a) => (
                <tr key={a.id}>
                  <td>{new Date(a.startedAt).toLocaleString()}</td>
                  <td>{a.repName}</td>
                  <td>{a.scenarioId}</td>
                  <td>{a.channel === "voice" ? "Voice" : "Typed rehearsal"}</td>
                  <td>{a.evaluation ? <Link href={`/review/${a.id}`}>{a.evaluation.coverageLabel}</Link> : a.status === "evaluation_failed" ? <Link href={`/review/${a.id}`}>Scoring failed — retry</Link> : a.status === "in_call" ? "Not finished" : <Link href={`/review/${a.id}`}>Not scored</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="notice warn">
        <p><strong>About real-call results.</strong> When you connect real call outcomes, this page will report contact rate, qualified next steps per connected call, and completed qualified visits per booking, kept separate from practice scores. Practice results are never presented as conversion improvement.</p>
      </div>
    </div>
  );
}
