"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, SKILL_LABEL } from "@/lib/client";
import type { Scenario } from "@/core/types";

export default function PracticeQueue() {
  const [list, setList] = useState<Scenario[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Scenario[]>("/api/scenarios?status=published").then(setList).catch((e) => setErr(e.message)); }, []);
  if (err) return <div className="notice error">{err}</div>;
  if (!list) return <p className="muted">Loading scenarios…</p>;
  const groups = Array.from(new Set(list.map((s) => s.industry)));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Practice calls</h1>
          <p className="muted">Each call is an outbound follow-up to an inbound inquiry. No real calls or messages are sent.</p>
        </div>
      </div>
      {list.length === 0 && <div className="notice">No published scenarios yet. A manager can publish one from Manager Studio.</div>}
      {groups.map((g) => (
        <section key={g} className="industry-group">
          <h2>{g}</h2>
          <div className="queue">
            {list.filter((s) => s.industry === g).map((s) => (
              <article key={s.id} className="scenario-card">
                <div className="row" style={{ gap: 6 }}>
                  <span className="tag">{SKILL_LABEL[s.targetSkill]}</span>
                  <span className={`tag ${s.difficulty === "hard" ? "brick" : s.difficulty === "medium" ? "amber" : "plain"}`}>{s.difficulty[0].toUpperCase() + s.difficulty.slice(1)}</span>
                  {!s.provenance.seed && <span className="tag plain">From your calls</span>}
                </div>
                <h3>{s.title}</h3>
                <div className="request">{s.brief.customerRequest}</div>
                <p className="muted" style={{ margin: 0 }}>{s.callObjective}</p>
                <div className="foot">
                  <small>{s.brief.customerName} · {s.brief.inquirySource}</small>
                  <Link className="btn small" href={`/practice/${s.id}`}>Open brief</Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
