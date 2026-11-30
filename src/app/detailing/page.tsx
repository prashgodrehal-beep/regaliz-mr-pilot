"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, useRepName } from "@/lib/client";

interface BrandCard { id: string; brand: string; company: string; indication: string; composition: string; visualAid?: { image: string; caption: string }; attempts: number; best: number | null; ready: boolean }

export default function MyBrands() {
  const [rep, setRep] = useRepName();
  const [draft, setDraft] = useState("");
  const [list, setList] = useState<BrandCard[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<BrandCard[]>(`/api/detailing/brands?rep=${encodeURIComponent(rep)}`).then(setList).catch((e) => setErr(e.message)); }, [rep]);
  if (err) return <div className="notice error">{err}</div>;
  if (!list) return <p className="muted">Loading your brands…</p>;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>My brands</h1>
          <p className="muted">Rehearse each brand's approved detailing story, solo or with a doctor, until you're ready to submit.</p>
        </div>
      </div>
      {!rep.trim() && (
        <form className="panel row" style={{ marginBottom: 20, alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); if (draft.trim()) setRep(draft.trim()); }}>
          <div className="field" style={{ flex: 1, margin: 0 }}>
            <label htmlFor="first-name">Welcome. What's your name?</label>
            <input id="first-name" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Ravi Kumar" autoFocus />
            <small className="muted">Your practice scores are saved under this name on this pilot.</small>
          </div>
          <button className="btn" disabled={!draft.trim()}>Start</button>
        </form>
      )}
      <div className="queue">
        {list.map((b) => (
          <article key={b.id} className="scenario-card">
            {b.visualAid && <img src={b.visualAid.image} alt={`${b.brand} visual aid`} style={{ width: "100%", borderRadius: 6, border: "1px solid var(--line)" }} />}
            <div className="row" style={{ gap: 6 }}>
              {b.ready ? <span className="tag">Ready to submit</span> : b.attempts ? <span className="tag amber">Practising</span> : <span className="tag plain">Not started</span>}
              {b.best != null && <span className="tag plain">Best {b.best}%</span>}
            </div>
            <h3>{b.brand}</h3>
            <p className="muted" style={{ margin: 0 }}>{b.indication} · {b.company}</p>
            <div className="foot">
              <small>{b.attempts} practice{b.attempts === 1 ? "" : "s"}</small>
              <Link className="btn small" href={`/detailing/${b.id}`}>Prepare</Link>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
