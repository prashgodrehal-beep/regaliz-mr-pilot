"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, SKILL_LABEL } from "@/lib/client";
import type { Playbook, Scenario, Source } from "@/core/types";

type Tab = "scenarios" | "calls" | "playbooks";

export default function Studio() {
  const [tab, setTab] = useState<Tab>("scenarios");
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const load = () =>
    Promise.all([api<Scenario[]>("/api/scenarios"), api<Source[]>("/api/sources"), api<Playbook[]>("/api/playbooks")])
      .then(([s, src, p]) => { setScenarios(s); setSources(src); setPlaybooks(p); })
      .catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const setStatus = async (id: string, status: string) => {
    try { await api(`/api/scenarios/${id}/status`, { body: { status } }); load(); } catch (e: any) { setErr(e.message); }
  };
  const delSource = async (id: string) => {
    if (!confirm("Delete this call transcript permanently? Published scenarios made from it stay available.")) return;
    try { await api(`/api/sources/${id}`, { method: "DELETE" }); load(); } catch (e: any) { setErr(e.message); }
  };
  const drafts = scenarios.filter((s) => s.status === "draft").length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Manager Studio</h1>
          <p className="muted">Your playbook is the source of truth. Imported calls only show how conversations unfold.</p>
        </div>
        <Link className="btn" href="/studio/import">Import a call</Link>
      </div>
      {err && <div className="notice error">{err}</div>}
      <div className="tabs" role="tablist">
        {([["scenarios", `Scenarios${drafts ? ` (${drafts} to review)` : ""}`], ["calls", "Imported calls"], ["playbooks", "Playbooks"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === "scenarios" && (
        <div className="panel" style={{ padding: 0, overflowX: "auto" }}>
          <table>
            <thead><tr><th>Scenario</th><th>Skill</th><th>Status</th><th>Version</th><th></th></tr></thead>
            <tbody>
              {scenarios.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link href={`/studio/scenario/${s.id}`}><strong>{s.title}</strong></Link>
                    <div className="muted" style={{ fontSize: "0.8125rem" }}>{s.industry} · {s.provenance.seed ? "Sample" : s.provenance.basedOnPattern?.slice(0, 80)}</div>
                  </td>
                  <td>{SKILL_LABEL[s.targetSkill]}</td>
                  <td><span className={`tag ${s.status === "published" ? "" : s.status === "draft" ? "amber" : "plain"}`}>{s.status === "draft" ? "Needs review" : s.status[0].toUpperCase() + s.status.slice(1)}</span></td>
                  <td>v{s.version} <small className="muted">· playbook v{s.playbookVersion}</small></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <Link className="btn small secondary" href={`/studio/scenario/${s.id}`}>Review</Link>{" "}
                    {s.status === "published" ? (
                      <button className="btn small ghost" onClick={() => setStatus(s.id, "draft")}>Unpublish</button>
                    ) : (
                      <button className="btn small" onClick={() => setStatus(s.id, "published")}>Publish</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "calls" && (
        <div className="panel stack">
          <p className="muted" style={{ margin: 0 }}>Source transcripts are stored separately from published practice material and are never shown to reps. Rep practice audio is not stored.</p>
          {sources.length === 0 && <p>No calls imported yet. <Link href="/studio/import">Import an approved transcript</Link> to generate practice variants.</p>}
          {sources.length > 0 && (
            <table>
              <thead><tr><th>Call</th><th>Lines</th><th>Redaction</th><th>Variants</th><th></th></tr></thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.id}>
                    <td><Link href={`/studio/source/${s.id}`}>{s.title}</Link><div className="muted" style={{ fontSize: "0.8125rem" }}>{new Date(s.createdAt).toLocaleDateString()}</div></td>
                    <td>{s.lines.length}</td>
                    <td>{s.redactionReviewed ? <span className="tag">Reviewed</span> : <span className="tag amber">Not reviewed</span>}</td>
                    <td>{s.generatedScenarioIds.length}</td>
                    <td><button className="btn small danger" onClick={() => delSource(s.id)}>Delete transcript</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "playbooks" && (
        <div className="grid-2">
          {playbooks.map((p) => (
            <div key={p.id} className="panel stack">
              <h3 style={{ margin: 0 }}>{p.name}</h3>
              <p className="muted" style={{ margin: 0 }}>{p.product} · v{p.version}</p>
              <p style={{ margin: 0, fontSize: "0.9375rem" }}>{p.productFacts.length} facts · {p.approvedClaims.length} approved claims · {p.prohibitedClaims.length} prohibited claims · {p.requiredDisclosures.length} required disclosures</p>
              <div><Link className="btn small secondary" href={`/studio/playbook/${p.id}`}>Edit playbook</Link></div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
