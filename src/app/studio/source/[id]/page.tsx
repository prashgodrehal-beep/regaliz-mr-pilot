"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, SKILL_LABEL } from "@/lib/client";
import type { Scenario, Source, SourceLine } from "@/core/types";

interface Suggestion { lineId: string; match: string; kind: string }

export default function SourceReview() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [src, setSrc] = useState<Source | null>(null);
  const [lines, setLines] = useState<SourceLine[]>([]);
  const [sugg, setSugg] = useState<Suggestion[]>([]);
  const [reviewed, setReviewed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Scenario[]>([]);
  const [notes, setNotes] = useState<string[]>([]);

  const apply = (r: { source: Source; suggestions: Suggestion[] }) => {
    setSrc(r.source);
    setLines(r.source.lines);
    setSugg(r.suggestions);
    setReviewed(r.source.redactionReviewed);
    setDirty(false);
  };
  useEffect(() => {
    api(`/api/sources/${id}`).then(apply).catch((e) => setMsg({ kind: "error", text: e.message }));
  }, [id]);
  useEffect(() => {
    if (!src?.generatedScenarioIds.length) return;
    Promise.all(src.generatedScenarioIds.map((sid) => api<Scenario>(`/api/scenarios/${sid}`).catch(() => null))).then((x) => setDrafts(x.filter(Boolean) as Scenario[]));
  }, [src?.generatedScenarioIds.join()]);

  const edit = (i: number, patch: Partial<SourceLine>) => {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    setDirty(true);
    setReviewed(false);
  };
  const save = async (markReviewed: boolean) => {
    setBusy("save");
    try {
      apply(await api(`/api/sources/${id}`, { method: "PUT", body: { lines, redactionReviewed: markReviewed } }));
      setMsg({ kind: "ok", text: markReviewed ? "Redaction confirmed. You can generate variants." : "Changes saved." });
    } catch (e: any) {
      setMsg({ kind: "error", text: e.message });
    }
    setBusy(null);
  };

  if (!src) return msg ? <div className="notice error">{msg.text}</div> : <p className="muted">Loading…</p>;
  const pending = sugg.filter((s) => lines.find((l) => l.id === s.lineId)?.text.includes(s.match));

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{src.title}</h1>
          <p className="muted">Fix speaker labels and mistakes, redact personal details, then draft practice variants.</p>
        </div>
        <button
          className="btn danger small"
          onClick={async () => {
            if (!confirm("Delete this transcript permanently? Generated scenarios stay; their link to this call is removed.")) return;
            await api(`/api/sources/${id}`, { method: "DELETE" });
            router.push("/studio");
          }}
        >
          Delete transcript
        </button>
      </div>
      {msg && <div className={`notice ${msg.kind === "error" ? "error" : msg.kind === "warn" ? "warn" : ""}`}>{msg.text}</div>}

      <div className="panel">
        <h2>1. Check the transcript</h2>
        <p className="muted">Set who is speaking on each line and correct transcription errors.</p>
        {lines.map((l, i) => (
          <div className="line-row" key={l.id}>
            <span className="lid">{l.id}{l.t != null && <><br />{Math.floor(l.t / 60)}:{String(Math.round(l.t % 60)).padStart(2, "0")}</>}</span>
            <select aria-label={`Speaker for ${l.id}`} value={l.speaker} onChange={(e) => edit(i, { speaker: e.target.value as SourceLine["speaker"] })}>
              <option value="rep">Rep</option>
              <option value="customer">Customer</option>
              <option value="unknown">Unknown</option>
            </select>
            <textarea aria-label={`Text of ${l.id}`} value={l.text} onChange={(e) => edit(i, { text: e.target.value })} rows={Math.max(1, Math.ceil(l.text.length / 90))} />
          </div>
        ))}
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn secondary" disabled={!dirty || !!busy} onClick={() => save(false)}>Save changes</button>
        </div>
      </div>

      <div className="panel stack">
        <h2>2. Redact personal details</h2>
        <p className="muted" style={{ margin: 0 }}>Remove names, phone numbers, emails, addresses and IDs. Generated scenarios always use fictional people and synthetic voices; no voice is cloned from a recording.</p>
        {pending.length > 0 ? (
          <>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {pending.map((s, i) => <li key={i}><span className="tag amber">{s.kind}</span> “{s.match}” in {s.lineId}</li>)}
            </ul>
            <div>
              <button
                className="btn secondary"
                disabled={!!busy || dirty}
                onClick={async () => {
                  setBusy("redact");
                  try { apply(await api(`/api/sources/${id}/redact`, { body: {} })); setMsg({ kind: "ok", text: "Suggested redactions applied. Read through once more for anything missed." }); } catch (e: any) { setMsg({ kind: "error", text: e.message }); }
                  setBusy(null);
                }}
              >
                Redact {pending.length} suggestion{pending.length > 1 ? "s" : ""}
              </button>
              {dirty && <small className="muted"> Save your edits first.</small>}
            </div>
          </>
        ) : (
          <p style={{ margin: 0 }}>No obvious personal details detected. Still read the transcript for names, places or anything identifying, and edit lines above to replace them.</p>
        )}
        <label className="check">
          <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
          I&apos;ve reviewed this transcript and removed identifying information.
        </label>
        <div><button className="btn" disabled={!reviewed || !!busy || (src.redactionReviewed && !dirty)} onClick={() => save(true)}>Confirm redaction</button></div>
      </div>

      <div className="panel stack">
        <h2>3. Draft practice variants</h2>
        <p className="muted" style={{ margin: 0 }}>Drafts three distinct fictional scenarios from this call&apos;s patterns. Nothing reaches reps until you review and publish.</p>
        <div>
          <button
            className="btn"
            disabled={!src.redactionReviewed || dirty || !!busy}
            onClick={async () => {
              setBusy("gen");
              setMsg(null);
              try {
                const r = await api<{ source: Source; scenarios: Scenario[]; notes: string[] }>(`/api/sources/${id}/generate`, { body: {} });
                setSrc(r.source);
                setDrafts(r.scenarios);
                setNotes(r.notes);
              } catch (e: any) {
                setMsg({ kind: "error", text: e.message });
              }
              setBusy(null);
            }}
          >
            {busy === "gen" ? "Drafting variants…" : drafts.length ? "Draft again (replaces drafts)" : "Draft 3 variants"}
          </button>
          {!src.redactionReviewed && <small className="muted"> Confirm redaction first.</small>}
        </div>
        {notes.map((n) => <div key={n} className="notice warn">{n}</div>)}

        {src.discrepancies.length > 0 && (
          <div className="notice warn">
            <strong>Conflicts with your playbook</strong> — the playbook wins; these won&apos;t be taught as correct.
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{src.discrepancies.map((d, i) => <li key={i}>{d.lineId}: {d.issue}</li>)}</ul>
          </div>
        )}

        {src.extraction && (
          <details>
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>What we found in this call</summary>
            <dl style={{ display: "grid", gridTemplateColumns: "180px 1fr", gap: "6px 12px", fontSize: "0.9375rem" }}>
              <dt>Customer intent</dt><dd>{src.extraction.customerIntent}</dd>
              <dt>Product questions</dt><dd>{src.extraction.productQuestions?.join(" / ") || "—"}</dd>
              <dt>Objections</dt><dd>{src.extraction.objections?.join(" / ") || "—"}</dd>
              <dt>Hidden constraints</dt><dd>{src.extraction.hiddenConstraints?.join(" / ") || "—"}</dd>
              <dt>Turning points</dt><dd>{src.extraction.turningPoints?.join(" / ") || "—"}</dd>
              <dt>Actual outcome</dt><dd>{src.extraction.outcomeType}: {src.extraction.actualOutcome}</dd>
            </dl>
          </details>
        )}

        {drafts.length > 0 && (
          <div className="grid-3">
            {drafts.map((d) => (
              <div className="scenario-card" key={d.id}>
                <div className="row" style={{ gap: 6 }}>
                  <span className="tag">{SKILL_LABEL[d.targetSkill]}</span>
                  <span className={`tag ${d.status === "published" ? "" : "amber"}`}>{d.status === "draft" ? "Needs review" : d.status}</span>
                </div>
                <h3>{d.title}</h3>
                <p className="muted" style={{ margin: 0 }}><strong>Based on:</strong> {d.provenance.basedOnPattern}</p>
                <div className="fictional"><strong>Fictional, editable:</strong> {d.provenance.fictionalFields.join("; ")}</div>
                <div className="foot"><Link className="btn small" href={`/studio/scenario/${d.id}`}>Review and edit</Link></div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
