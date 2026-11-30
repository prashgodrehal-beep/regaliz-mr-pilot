"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, OUTCOME_LABEL, useRepName, useRole } from "@/lib/client";
import type { Attempt, Playbook, Rubric, Scenario } from "@/core/types";
import { TranscriptDetails } from "@/components/Transcript";

interface Data { attempt: Attempt; scenario: Scenario; playbook: Playbook; rubric: Rubric }

export default function Review() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hl, setHl] = useState<string | null>(null);
  const [variant, setVariant] = useState<Scenario | null>(null);
  const [role] = useRole();

  const load = () => api<Data>(`/api/attempts/${attemptId}`).then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [attemptId]);
  useEffect(() => {
    if (!d) return;
    api<Scenario[]>("/api/scenarios?status=published").then((list) => {
      const others = list.filter((s) => s.id !== d.scenario.id);
      setVariant(others.find((s) => s.targetSkill === d.scenario.targetSkill && s.industry === d.scenario.industry) ?? others.find((s) => s.targetSkill === d.scenario.targetSkill) ?? others.find((s) => s.industry === d.scenario.industry) ?? null);
    }).catch(() => {});
  }, [d?.scenario.id]);

  const evaluate = async (useOffline: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/attempts/${attemptId}/evaluate`, { body: { useOffline } });
    } catch (e: any) {
      setErr(e.message);
    }
    await load();
    setBusy(false);
  };

  const showTurn = (id: string) => {
    setHl(id);
    const det = document.querySelector("details.transcript") as HTMLDetailsElement | null;
    if (det) det.open = true;
    setTimeout(() => document.getElementById(`turn-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  };

  if (err && !d) return <div className="notice error">{err}</div>;
  if (!d) return <p className="muted">Loading your coaching…</p>;
  const { attempt: a, scenario: s } = d;
  const e = a.evaluation;
  const o = a.override;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Coaching review</h1>
          <p className="muted">{s.title} · {a.repName} · {new Date(a.startedAt).toLocaleString()}</p>
        </div>
        <div className="row">
          <Link className="btn secondary" href={`/practice/${s.id}`}>Retry with the same customer</Link>
          {variant && <Link className="btn" href={`/practice/${variant.id}`}>Try a new variant</Link>}
        </div>
      </div>

      {a.channel === "typed" && <div className="notice warn">Typed rehearsal — not a voice exercise. Voice delivery is not scored.</div>}

      {!e && (
        <div className="panel stack">
          <h2>{a.status === "evaluation_failed" ? "Scoring didn't finish" : "Not scored yet"}</h2>
          {a.evaluationError && <div className="notice error">{a.evaluationError}</div>}
          {err && <div className="notice error">{err}</div>}
          <p className="muted">Your call is saved. You can retry the evaluation now.</p>
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => evaluate(false)}>{busy ? "Scoring…" : "Retry evaluation"}</button>
            <button className="btn secondary" disabled={busy} onClick={() => evaluate(true)}>Score with the rule-based evaluator</button>
          </div>
          <TranscriptDetails turns={a.turns} open />
        </div>
      )}

      {e && (
        <>
          <div className="panel score-head">
            <div className="score">
              {fmt(o?.assessedPoints ?? e.assessedPoints)}<small>/{e.assessedMax}</small>
            </div>
            <div>
              <div style={{ fontSize: "1.125rem", fontWeight: 600 }}>{Math.round(((o?.assessedPoints ?? e.assessedPoints) / Math.max(1, e.assessedMax)) * 100)}% of assessed points</div>
              <div className="coverage">{e.coverageLabel}</div>
              <div className="row" style={{ marginTop: 8, gap: 6 }}>
                <span className="tag plain">{e.evaluator === "claude" ? `Claude evaluator (${e.model})` : "Rule-based evaluator"}</span>
                <span className="tag plain">Rubric {d.rubric.name.split(" (")[0]} v{e.rubricVersion}</span>
                {o && <span className="tag amber">Adjusted by {o.by}</span>}
              </div>
              {o && <p className="muted" style={{ marginTop: 8 }}>Manager adjustment: “{o.reason}”. Original score {fmt(e.assessedPoints)}/{e.assessedMax} is kept below.</p>}
            </div>
          </div>

          <div className="takeaways">
            <div className="panel">
              <h3>What you did well</h3>
              <p>{e.didWell.text}</p>
              <Evidence ids={e.didWell.evidence} onShow={showTurn} />
            </div>
            <div className="panel" style={{ borderColor: "var(--moss-2)", background: "var(--moss)" }}>
              <h3>Practise next</h3>
              <p>{e.practiseNext.text}</p>
              <Evidence ids={e.practiseNext.evidence} onShow={showTurn} />
            </div>
          </div>

          {e.flags.length > 0 && (
            <div className="panel">
              <h3>Flagged moments</h3>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {e.flags.map((f, i) => (
                  <li key={i}>
                    <span className="tag brick">{f.label}</span> {f.note} <Evidence ids={[f.turnId]} onShow={showTurn} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="panel">
            <h2>Breakdown</h2>
            {e.criteria.map((c) => {
              const over = o?.criteria[c.id];
              const pts = over ?? c.points;
              return (
                <div className="crit" key={c.id}>
                  <div>
                    <strong>{c.label}</strong>
                    {c.status !== "assessed" && (
                      <div><span className={`tag ${c.status === "insufficient_evidence" ? "amber" : "plain"}`}>{c.status === "insufficient_evidence" ? "Insufficient evidence" : "Not applicable"}</span></div>
                    )}
                  </div>
                  <div>
                    {c.status === "assessed" ? (
                      <>
                        <div className="pts">{fmt(pts!)}<small className="muted">/{c.maxPoints}</small></div>
                        <div className="bar"><i style={{ width: `${(pts! / c.maxPoints) * 100}%` }} /></div>
                        {over != null && over !== c.points && <small className="muted">was {fmt(c.points!)}</small>}
                      </>
                    ) : (
                      <div className="pts muted">—<small>/{c.maxPoints}</small></div>
                    )}
                  </div>
                  <div>
                    <div>{c.rationale}</div>
                    {c.capped && <div className="muted" style={{ fontSize: "0.875rem" }}>Capped at {c.capped.maxPoints}: {c.capped.reason}</div>}
                    <Evidence ids={c.evidence} onShow={showTurn} />
                    {c.tryInstead && !(c.status === "assessed" && pts === c.maxPoints) && <div className="try">Try instead: {c.tryInstead}</div>}
                  </div>
                </div>
              );
            })}
          </div>

          {a.repNextStep && (
            <div className="panel">
              <h3>Your recorded next step</h3>
              <p style={{ marginBottom: 4 }}><strong>{OUTCOME_LABEL[a.repNextStep.type]}</strong>: {a.repNextStep.detail}</p>
              <p className="muted">{a.repNextStep.rationale}</p>
              <p className="muted" style={{ marginBottom: 0 }}>
                What the customer actually agreed to: {a.state.agreement ? <><strong>{OUTCOME_LABEL[a.state.agreement.type]}</strong> <Evidence ids={[a.state.agreement.turnId]} onShow={showTurn} /></> : <strong>nothing</strong>}
              </p>
            </div>
          )}

          {role === "manager" && <Override attempt={a} onDone={load} />}
          <TranscriptDetails turns={a.turns} highlight={hl} />
          {a.engineNotes.length > 0 && <p className="muted">Engine notes: {a.engineNotes.join(" ")}</p>}
        </>
      )}
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function Evidence({ ids, onShow }: { ids: string[]; onShow: (id: string) => void }) {
  if (!ids.length) return null;
  return (
    <span className="evidence" aria-label="Evidence">
      {ids.map((id) => (
        <button key={id} type="button" onClick={() => onShow(id)} title={`Show turn ${id} in the transcript`}>{id}</button>
      ))}
    </span>
  );
}

function Override({ attempt, onDone }: { attempt: Attempt; onDone: () => void }) {
  const e = attempt.evaluation!;
  const [rep] = useRepName();
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(e.criteria.filter((c) => c.status === "assessed").map((c) => [c.id, attempt.override?.criteria[c.id] ?? c.points!])));
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <details className="panel">
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>Manager: adjust scores</summary>
      <form
        className="stack"
        style={{ marginTop: 12 }}
        onSubmit={async (ev) => {
          ev.preventDefault();
          try {
            await api(`/api/attempts/${attempt.id}/override`, { body: { by: rep || "Manager", reason, criteria: vals } });
            setMsg("Adjustment saved. The original evaluation is kept.");
            onDone();
          } catch (er: any) {
            setMsg(er.message);
          }
        }}
      >
        <div className="grid-3">
          {e.criteria.filter((c) => c.status === "assessed").map((c) => (
            <div key={c.id}>
              <label htmlFor={`ov-${c.id}`}>{c.label} <span className="hint">0–{c.maxPoints}</span></label>
              <input id={`ov-${c.id}`} type="number" min={0} max={c.maxPoints} step={0.5} value={vals[c.id]} onChange={(x) => setVals({ ...vals, [c.id]: Number(x.target.value) })} />
            </div>
          ))}
        </div>
        <div className="field">
          <label htmlFor="ov-reason">Reason <span className="hint">— required, shown to the rep</span></label>
          <textarea id="ov-reason" required minLength={10} value={reason} onChange={(x) => setReason(x.target.value)} />
        </div>
        {msg && <div className="notice">{msg}</div>}
        <button className="btn">Save adjustment</button>
      </form>
    </details>
  );
}
