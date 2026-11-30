"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { Playbook } from "@/core/types";

const lines = (a: string[]) => a.join("\n");
const unlines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export default function PlaybookEditor() {
  const { id } = useParams<{ id: string }>();
  const [p, setP] = useState<Playbook | null>(null);
  const [behaviours, setBehaviours] = useState("");
  const [claims, setClaims] = useState("");
  const [msg, setMsg] = useState<{ kind: string; text: string } | null>(null);
  useEffect(() => {
    api<Playbook>(`/api/playbooks/${id}`).then((x) => {
      setP(x);
      setBehaviours(JSON.stringify({ scriptBehaviours: x.scriptBehaviours, requiredDisclosures: x.requiredDisclosures }, null, 2));
      setClaims(JSON.stringify(x.prohibitedClaims, null, 2));
    }).catch((e) => setMsg({ kind: "error", text: e.message }));
  }, [id]);
  if (!p) return msg ? <div className="notice error">{msg.text}</div> : <p className="muted">Loading…</p>;
  const up = (patch: Partial<Playbook>) => setP({ ...p, ...patch });
  const ListField = ({ k, label, hint }: { k: "productFacts" | "approvedClaims" | "commonObjections" | "acceptableNextSteps"; label: string; hint?: string }) => (
    <div className="field">
      <label htmlFor={k}>{label} <span className="hint">— one per line{hint ? `. ${hint}` : ""}</span></label>
      <textarea id={k} defaultValue={lines(p[k])} onBlur={(e) => up({ [k]: unlines(e.target.value) } as any)} />
    </div>
  );

  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setMsg(null);
        let b: any, c: any;
        try { b = JSON.parse(behaviours); c = JSON.parse(claims); } catch { setMsg({ kind: "error", text: "Script behaviours or prohibited claims contain invalid JSON." }); return; }
        try {
          const saved = await api<Playbook>(`/api/playbooks/${id}`, { method: "PUT", body: { ...p, ...b, prohibitedClaims: c } });
          setP(saved);
          setMsg({ kind: "ok", text: `Saved as playbook v${saved.version}. Scenarios pick up the new version when you next publish them.` });
        } catch (er: any) { setMsg({ kind: "error", text: er.message }); }
      }}
    >
      <div className="page-head">
        <div>
          <h1>{p.name}</h1>
          <p className="muted">Playbook v{p.version}. This is the source of truth for scoring product accuracy.</p>
        </div>
        <button className="btn">Save playbook</button>
      </div>
      {msg && <div className={`notice ${msg.kind === "error" ? "error" : ""}`}>{msg.text}</div>}
      <div className="panel">
        <div className="grid-3">
          <div className="field"><label htmlFor="company">Company</label><input id="company" value={p.company} onChange={(e) => up({ company: e.target.value })} /></div>
          <div className="field"><label htmlFor="product">Product</label><input id="product" value={p.product} onChange={(e) => up({ product: e.target.value })} /></div>
          <div className="field"><label htmlFor="industry">Industry</label><input id="industry" value={p.industry} onChange={(e) => up({ industry: e.target.value })} /></div>
        </div>
        <ListField k="productFacts" label="Product facts" />
        <ListField k="approvedClaims" label="Approved claims" />
        <div className="field"><label htmlFor="pricing">Pricing guidance</label><textarea id="pricing" value={p.pricingGuidance} onChange={(e) => up({ pricingGuidance: e.target.value })} /></div>
        <ListField k="commonObjections" label="Common objections" />
        <ListField k="acceptableNextSteps" label="Acceptable next steps" />
      </div>
      <div className="panel">
        <h2>Call script and required disclosures</h2>
        <p className="muted">Write each item as an observable behaviour. Natural paraphrases count. Add <code>exactWording</code> only for items that must be said word for word, and set <code>mandatory</code> to true.</p>
        <textarea className="code" style={{ minHeight: 280 }} value={behaviours} onChange={(e) => setBehaviours(e.target.value)} aria-label="Script behaviours and required disclosures (JSON)" />
      </div>
      <div className="panel">
        <h2>Prohibited claims</h2>
        <p className="muted">Phrases that flag a claim the playbook doesn&apos;t support, such as a savings guarantee or an invented discount. Each is flagged at the exact moment it&apos;s said. Negated statements (“I can&apos;t guarantee…”) don&apos;t count.</p>
        <textarea className="code" style={{ minHeight: 280 }} value={claims} onChange={(e) => setClaims(e.target.value)} aria-label="Prohibited claims (JSON)" />
      </div>
    </form>
  );
}
