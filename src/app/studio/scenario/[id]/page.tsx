"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, OUTCOME_LABEL, SKILL_LABEL } from "@/lib/client";
import type { Scenario } from "@/core/types";

const lines = (a: string[]) => a.join("\n");
const unlines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const csv = (a: string[]) => a.join(", ");
const uncsv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

export default function ScenarioEditor() {
  const { id } = useParams<{ id: string }>();
  const [s, setS] = useState<Scenario | null>(null);
  const [json, setJson] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Scenario>(`/api/scenarios/${id}`).then(setS).catch((e) => setMsg({ kind: "error", text: e.message })); }, [id]);
  if (!s) return msg ? <div className="notice error">{msg.text}</div> : <p className="muted">Loading…</p>;

  const up = (patch: Partial<Scenario>) => setS({ ...s, ...patch });
  const upC = (patch: Partial<Scenario["customer"]>) => setS({ ...s, customer: { ...s.customer, ...patch } });
  const upB = (patch: Partial<Scenario["brief"]>) => setS({ ...s, brief: { ...s.brief, ...patch } });

  const save = async (publish?: "published" | "draft") => {
    setBusy(true);
    setMsg(null);
    let body = s;
    if (json !== null) {
      try { body = JSON.parse(json); } catch { setMsg({ kind: "error", text: "The JSON has a syntax error. Fix it or switch back to the form." }); setBusy(false); return; }
    }
    try {
      let saved = await api<Scenario>(`/api/scenarios/${id}`, { method: "PUT", body });
      if (publish) saved = await api<Scenario>(`/api/scenarios/${id}/status`, { body: { status: publish } });
      setS(saved);
      setJson(null);
      setMsg({ kind: "ok", text: publish === "published" ? `Published v${saved.version}. Reps can practise it now.` : publish === "draft" ? "Unpublished." : `Saved as v${saved.version}.` });
    } catch (e: any) {
      setMsg({ kind: "error", text: e.message });
    }
    setBusy(false);
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{s.title}</h1>
          <p className="muted">v{s.version} · playbook v{s.playbookVersion} · {s.status === "draft" ? "Needs review — not visible to reps" : s.status}</p>
        </div>
        <div className="row">
          <button className="btn secondary" disabled={busy} onClick={() => save()}>Save</button>
          {s.status === "published" ? (
            <>
              <Link className="btn secondary" href={`/practice/${s.id}`}>Try it</Link>
              <button className="btn ghost" disabled={busy} onClick={() => save("draft")}>Unpublish</button>
            </>
          ) : (
            <button className="btn" disabled={busy} onClick={() => save("published")}>Save and publish</button>
          )}
        </div>
      </div>
      {msg && <div className={`notice ${msg.kind === "error" ? "error" : ""}`} role="status">{msg.text}</div>}

      {!s.provenance.seed && (
        <div className="fictional">
          <strong>Based on:</strong> {s.provenance.basedOnPattern || "—"}<br />
          <strong>AI-invented, fictional and editable:</strong> {s.provenance.fictionalFields.join("; ") || "—"}
          {s.provenance.sourceId && <><br /><small>Source call: {s.provenance.sourceId}</small></>}
        </div>
      )}

      <div className="row">
        <button className="btn ghost small" onClick={() => setJson(json === null ? JSON.stringify(s, null, 2) : null)}>{json === null ? "Edit everything as JSON" : "Back to the form (discard JSON edits)"}</button>
      </div>

      {json !== null ? (
        <div className="panel">
          <label htmlFor="json">Full scenario <span className="hint">— validated on save</span></label>
          <textarea id="json" className="code" value={json} onChange={(e) => setJson(e.target.value)} />
        </div>
      ) : (
        <>
          <div className="panel">
            <h2>Basics</h2>
            <div className="grid-3">
              <div className="field"><label htmlFor="title">Title</label><input id="title" value={s.title} onChange={(e) => up({ title: e.target.value })} /></div>
              <div className="field"><label htmlFor="diff">Difficulty</label>
                <select id="diff" value={s.difficulty} onChange={(e) => up({ difficulty: e.target.value as any })}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></div>
              <div className="field"><label htmlFor="skill">Target skill</label>
                <select id="skill" value={s.targetSkill} onChange={(e) => up({ targetSkill: e.target.value as any })}>{["opening", "discovery", "product", "objections", "next_step"].map((k) => <option key={k} value={k}>{SKILL_LABEL[k]}</option>)}</select></div>
            </div>
            <div className="field"><label htmlFor="obj">Call objective</label><input id="obj" value={s.callObjective} onChange={(e) => up({ callObjective: e.target.value })} /></div>
          </div>

          <div className="panel">
            <h2>Rep-visible brief</h2>
            <div className="grid-3">
              <div className="field"><label htmlFor="cn">Customer name (fictional)</label><input id="cn" value={s.brief.customerName} onChange={(e) => upB({ customerName: e.target.value })} /></div>
              <div className="field"><label htmlFor="src">Inquiry source</label><input id="src" value={s.brief.inquirySource} onChange={(e) => upB({ inquirySource: e.target.value })} /></div>
              <div className="field"><label htmlFor="req">Customer request</label><input id="req" value={s.brief.customerRequest} onChange={(e) => upB({ customerRequest: e.target.value })} /></div>
            </div>
            <div className="field"><label htmlFor="offer">Approved offer details <span className="hint">— one per line</span></label><textarea id="offer" value={lines(s.brief.offerDetails)} onChange={(e) => upB({ offerDetails: unlines(e.target.value) })} /></div>
          </div>

          <div className="panel">
            <h2>Private customer profile</h2>
            <div className="grid-2">
              <div className="field"><label htmlFor="persona">Persona</label><textarea id="persona" value={s.customer.persona} onChange={(e) => upC({ persona: e.target.value })} /></div>
              <div className="field"><label htmlFor="goal">Goal</label><textarea id="goal" value={s.customer.goal} onChange={(e) => upC({ goal: e.target.value })} /></div>
            </div>
            <div className="grid-3">
              <div className="field"><label htmlFor="urg">Urgency</label><input id="urg" value={s.customer.urgency} onChange={(e) => upC({ urgency: e.target.value })} /></div>
              <div className="field"><label htmlFor="kn">Knowledge level</label><input id="kn" value={s.customer.knowledgeLevel} onChange={(e) => upC({ knowledgeLevel: e.target.value })} /></div>
              <div className="field"><label htmlFor="tl">Time limit (seconds) <span className="hint">— blank for none</span></label><input id="tl" type="number" value={s.customer.timeLimitSeconds ?? ""} onChange={(e) => upC({ timeLimitSeconds: e.target.value ? Number(e.target.value) : undefined })} /></div>
            </div>
            <div className="field"><label htmlFor="open">Opening line</label><input id="open" value={s.customer.openingLine} onChange={(e) => upC({ openingLine: e.target.value })} /></div>
            <div className="field"><label htmlFor="qs">Questions the customer asks <span className="hint">— one per line</span></label><textarea id="qs" value={lines(s.customer.questions)} onChange={(e) => upC({ questions: unlines(e.target.value) })} /></div>

            <h3 style={{ marginTop: 20 }}>Facts and disclosure rules</h3>
            <p className="muted">“Only if asked” facts come out when the rep asks a relevant question. Recognised phrasings help the offline customer; Claude also understands other paraphrases.</p>
            {s.customer.facts.map((f, i) => (
              <div key={f.id} className="panel" style={{ background: "var(--paper)", marginTop: 10 }}>
                <div className="grid-3">
                  <div className="field"><label>Label <span className="hint">({f.id})</span></label><input value={f.label} onChange={(e) => upC({ facts: s.customer.facts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} /></div>
                  <div className="field"><label>Disclosure</label>
                    <select value={f.disclosure} onChange={(e) => upC({ facts: s.customer.facts.map((x, j) => (j === i ? { ...x, disclosure: e.target.value as any } : x)) })}><option value="on_ask">Only if asked</option><option value="volunteer">May volunteer</option></select></div>
                  <label className="check" style={{ marginTop: 28 }}><input type="checkbox" checked={f.critical} onChange={(e) => upC({ facts: s.customer.facts.map((x, j) => (j === i ? { ...x, critical: e.target.checked } : x)) })} /> Critical for the outcome</label>
                </div>
                <div className="field"><label>What the customer says</label><input value={f.text} onChange={(e) => upC({ facts: s.customer.facts.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} /></div>
                <div className="grid-2">
                  <div className="field"><label>Unlocked by questions about</label><input value={f.askedAbout} onChange={(e) => upC({ facts: s.customer.facts.map((x, j) => (j === i ? { ...x, askedAbout: e.target.value } : x)) })} /></div>
                  <div className="field"><label>Recognised phrasings <span className="hint">— comma-separated</span></label><input value={csv(f.triggers)} onChange={(e) => upC({ facts: s.customer.facts.map((x, j) => (j === i ? { ...x, triggers: uncsv(e.target.value) } : x)) })} /></div>
                </div>
              </div>
            ))}
          </div>

          <div className="panel">
            <h2>Outcome rules</h2>
            <div className="field" style={{ maxWidth: 320 }}><label htmlFor="best">Best outcome for this scenario</label>
              <select id="best" value={s.bestOutcome} onChange={(e) => up({ bestOutcome: e.target.value as any })}>{Object.entries(OUTCOME_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <table style={{ marginTop: 12 }}>
              <thead><tr><th>Outcome</th><th>Customer accepts?</th><th>Must be established first</th><th>Credit (0–1)</th><th>Acceptance line</th></tr></thead>
              <tbody>
                {s.outcomes.map((o, i) => (
                  <tr key={o.type}>
                    <td>{OUTCOME_LABEL[o.type]}</td>
                    <td><input type="checkbox" aria-label={`${o.type} acceptable`} checked={o.acceptable} onChange={(e) => up({ outcomes: s.outcomes.map((x, j) => (j === i ? { ...x, acceptable: e.target.checked } : x)) })} /></td>
                    <td><input aria-label={`${o.type} required facts`} value={csv(o.requiresFacts)} onChange={(e) => up({ outcomes: s.outcomes.map((x, j) => (j === i ? { ...x, requiresFacts: uncsv(e.target.value) } : x)) })} /></td>
                    <td style={{ width: 90 }}><input type="number" min={0} max={1} step={0.05} aria-label={`${o.type} credit`} value={o.quality} onChange={(e) => up({ outcomes: s.outcomes.map((x, j) => (j === i ? { ...x, quality: Number(e.target.value) } : x)) })} /></td>
                    <td><input aria-label={`${o.type} acceptance line`} value={o.acceptReply} onChange={(e) => up({ outcomes: s.outcomes.map((x, j) => (j === i ? { ...x, acceptReply: e.target.value } : x)) })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted" style={{ marginTop: 8 }}>Fact IDs: {s.customer.facts.map((f) => f.id).join(", ")}</p>
          </div>
        </>
      )}
    </div>
  );
}
