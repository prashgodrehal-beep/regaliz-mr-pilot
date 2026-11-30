// End-to-end API verification against a running server.
// Usage: node scripts/e2e-api.mjs [baseUrl]
const BASE = process.argv[2] || "http://localhost:3000";
let pass = 0, fail = 0;
const log = (ok, name, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
async function call(path, body, method) {
  const r = await fetch(BASE + path, { method: method ?? (body ? "POST" : "GET"), headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  return { status: r.status, data };
}

const TRANSCRIPT = `[00:00] Rep: Hello, am I speaking with Mr. Rajesh Khanna? This is Vikas from SunPeak Solar.
[00:04] Customer: Yes, speaking.
[00:06] Rep: You'd filled our form for rooftop solar yesterday. Is this a good time for two minutes?
[00:10] Customer: Okay, go ahead, but quickly.
[00:13] Rep: What made you look at solar?
[00:16] Customer: The bill is crazy, around 5,000 every month. I want to bring it down.
[00:21] Rep: Understood. Is it your own house or an apartment?
[00:24] Customer: Apartment, top floor. But the terrace is common, the society decides what goes there.
[00:30] Rep: Got it. Have you spoken to the society secretary yet?
[00:33] Customer: Not yet. Also, another company told me ₹1.9 lakh. Why would I pay more?
[00:38] Rep: We guarantee you will save 90% on your bill, so it pays back fast.
[00:42] Customer: Hmm, guarantee? Okay... but I need the society's permission first.
[00:46] Rep: Then let me call you after you speak to the secretary. When is their meeting?
[00:50] Customer: Saturday. Call me Monday, my number is 98450 12345, or email rajesh.k@example.com.
[00:54] Rep: Perfect, I'll call you Monday at 11.`;

async function play(scenarioId, lines, channel = "typed") {
  const a = (await call("/api/attempts", { scenarioId, repName: "E2E Rep", channel })).data;
  let t = 1000;
  for (const text of lines) {
    const r = await call(`/api/attempts/${a.id}/turn`, { text, startMs: channel === "voice" ? t : null, endMs: channel === "voice" ? t + text.split(" ").length * 400 : null, confidence: 0.9 });
    t += 8000;
    if (r.status !== 200 || r.data.ended) break;
  }
  return a.id;
}

(async () => {
  // ---- Flow 1: transcript → 3 variants → edit → publish
  const pbs = (await call("/api/playbooks")).data;
  const solar = pbs.find((p) => p.industry === "Solar");
  let r = await call("/api/sources", { title: "E2E apartment owner", playbookId: solar.id, raw: TRANSCRIPT, approvedForTraining: true });
  log(r.status === 201, "Import approved transcript", `${r.data?.source?.lines?.length} lines, ${r.data?.suggestions?.length} redaction suggestions`);
  const src = r.data.source;
  log(src.lines.every((l) => l.speaker !== "unknown") && src.lines[0].t === 0 && src.lines[14].t === 54, "Speaker labels and timestamps parsed");
  r = await call(`/api/sources/${src.id}/generate`, {});
  log(r.status === 409, "Generation blocked before redaction review", r.data?.error);
  r = await call(`/api/sources/${src.id}/redact`, {});
  const redacted = r.data.source.lines.map((l) => l.text).join(" ");
  log(!/98450|rajesh\.k@|Rajesh Khanna|Vikas/.test(redacted), "Phone, email and names redacted", redacted.match(/\[[A-Z]+\]/g)?.join(" "));
  const fixed = r.data.source.lines.map((l) => (l.id === "L2" ? { ...l, text: "Yes, speaking. Who is this?" } : l));
  r = await call(`/api/sources/${src.id}`, { lines: fixed, redactionReviewed: true }, "PUT");
  log(r.status === 200 && r.data.lines[1].text.includes("Who is this"), "Manager edit of transcript line saved + redaction confirmed");
  r = await call(`/api/sources/${src.id}/generate`, {});
  const variants = r.data?.scenarios ?? [];
  log(r.status === 200 && variants.length === 3, "Drafted 3 variants", variants.map((v) => `${v.title} [${v.targetSkill}]`).join(" | "));
  log(new Set(variants.map((v) => v.targetSkill)).size === 3, "Variants practise 3 distinct skills");
  log(variants.every((v) => v.status === "draft" && v.provenance.basedOnPattern && v.provenance.fictionalFields.length), "Each variant is a draft with 'based on' + fictional labels");
  log(r.data.source.discrepancies.some((d) => /guarantee/i.test(d.issue)), "Recording-vs-playbook conflict flagged", r.data.source.discrepancies.map((d) => `${d.lineId}: ${d.issue}`).join(" | "));
  const queueBefore = (await call("/api/scenarios?status=published")).data.length;
  log(!(await call("/api/scenarios?status=published")).data.some((s) => s.id === variants[0].id), "Drafts are NOT visible to reps before review");
  const edited = { ...variants[1], difficulty: "medium", title: "Apartment owner — society approval (edited)", callObjective: "Find the terrace constraint before offering a survey." };
  r = await call(`/api/scenarios/${edited.id}`, edited, "PUT");
  log(r.status === 200 && r.data.version === 2, "Manager edited facts/difficulty → version bumped", `v${r.data?.version}`);
  r = await call(`/api/scenarios/${edited.id}/status`, { status: "published" });
  const queueAfter = (await call("/api/scenarios?status=published")).data;
  log(r.status === 200 && queueAfter.some((s) => s.id === edited.id) && queueAfter.length === queueBefore + 1, "Published variant appears in rep queue");
  const pv = await play(edited.id, ["Hi, this is Prashanth from SunPeak Solar about your inquiry. Is now a good time?", "Do you own the terrace, or does the society control it?"]);
  const pva = (await call(`/api/attempts/${pv}`)).data.attempt;
  log(pva.state.disclosedFactIds.length > 0, "Published variant is playable and reveals its constraint", pva.turns.at(-1).text);

  // ---- Flow 2: roof access asked two ways
  const opening = "Hi, this is Prashanth from SunPeak Solar. You'd messaged us on the website chat about rooftop solar. Is now a good time for two minutes?";
  const a1 = (await call(`/api/attempts/${await play("sc-solar-shared-roof", [opening, "Before we plan the survey, do you have access to the roof?"])}`)).data.attempt;
  const a2 = (await call(`/api/attempts/${await play("sc-solar-shared-roof", [opening, "Where would the panels actually go — who looks after the top of your building?"])}`)).data.attempt;
  log(a1.state.disclosedFactIds.includes("terrace_access") && a2.state.disclosedFactIds.includes("terrace_access"), "Roof access asked two ways → same constraint", `"${a2.turns.at(-1).text.slice(0, 70)}…"`);
  const a3 = (await call(`/api/attempts/${await play("sc-solar-shared-roof", [opening, "Great, I'll book the survey for tomorrow at 10 am."])}`)).data.attempt;
  log(!a3.state.agreement && a3.state.pushbacks.length > 0, "Premature survey offer gets pushback", `"${a3.turns.at(-1).text}"`);

  // ---- Flow 3: strong vs weak on the same scenario (voice timings supplied)
  const STRONG = [
    opening,
    "Happy to help. Before we plan anything, can I ask whether you live in an independent house or an apartment?",
    "Got it. Do you have access to the terrace, or does the society manage it?",
    "Honestly I can't guarantee a number — savings depend on your bill and shading. Typical homes with a ₹3,000 bill see 60 to 90 percent lower bills; we confirm an estimate after the survey. Does that address the concern?",
    "And what is your monthly electricity bill roughly?",
    "How soon could you check with the secretary?",
    "So just to confirm: you're on the 4th floor, the society controls the terrace, and the committee meets Saturday. How about you check with the secretary first, and I follow up on Monday once you have approval?",
    "Perfect. I'll call you Monday at 11 am. Thanks for your time!",
  ];
  const WEAK = ["Hello sir, solar is the best investment, you will save a lot of money and our company is number one.", "Yes I guarantee you will save at least 80% on your bill.", "Great, I'll book the survey for tomorrow at 10 am.", "Okay I've booked you for tomorrow, our engineer will come."];
  const sId = await play("sc-solar-shared-roof", STRONG, "voice");
  await call(`/api/attempts/${sId}/end`, { repNextStep: { type: "deferral", detail: "Call Monday 11am after secretary approval", rationale: "Society controls the terrace." } });
  const sE = (await call(`/api/attempts/${sId}/evaluate`, {})).data.evaluation;
  const wId = await play("sc-solar-shared-roof", WEAK, "voice");
  await call(`/api/attempts/${wId}/end`, { repNextStep: { type: "booking", detail: "Survey tomorrow 10am", rationale: "Customer wants it fast." } });
  const wE = (await call(`/api/attempts/${wId}/evaluate`, {})).data.evaluation;
  console.log(`      strong: ${sE.coverageLabel} | ${sE.criteria.map((c) => `${c.id}=${c.points ?? "—"}`).join(" ")}`);
  console.log(`      weak:   ${wE.coverageLabel} | ${wE.criteria.map((c) => `${c.id}=${c.points ?? "—"}`).join(" ")}`);
  log(sE.assessedPoints - wE.assessedPoints >= 40, "Strong call outscores weak call on the same scenario", `${sE.assessedPoints} vs ${wE.assessedPoints}`);
  const wAttempt = (await call(`/api/attempts/${wId}`)).data.attempt;
  const ids = new Set(wAttempt.turns.map((t) => t.id));
  log(wE.criteria.every((c) => c.evidence.every((e) => ids.has(e))) && wE.flags.some((f) => f.flagId === "savings_guarantee" && ids.has(f.turnId)), "Weak call evidence cites real turns incl. the guarantee moment", wE.flags.map((f) => `${f.label}@${f.turnId}`).join(", "));
  const wNs = wE.criteria.find((c) => c.id === "next_step");
  log(/did not agree/.test(wNs.rationale), "Rep-recorded booking without customer agreement is called out", wNs.rationale);

  // ---- Flow 4: missing voice evidence
  const tId = await play("sc-solar-shared-roof", STRONG, "typed");
  await call(`/api/attempts/${tId}/end`, { repNextStep: { type: "deferral", detail: "Monday", rationale: "Society" } });
  const tE = (await call(`/api/attempts/${tId}/evaluate`, {})).data.evaluation;
  const v = tE.criteria.find((c) => c.id === "voice");
  log(v.status === "insufficient_evidence" && v.points === null && tE.assessedMax === 90, "Missing voice evidence → voice delivery unassessed", tE.coverageLabel);

  // ---- Override preserves original
  r = await call(`/api/attempts/${tId}/override`, { by: "Manager", reason: "Rep paraphrased the disclosure acceptably.", criteria: { product: 15 } });
  log(r.status === 200 && r.data.evaluation.assessedPoints === tE.assessedPoints && r.data.override.reason, "Manager override stored; original evaluation untouched");
  r = await call(`/api/attempts/${tId}/override`, { by: "Manager", reason: "Trying an invalid score here.", criteria: { product: 99 } });
  log(r.status === 400, "Override rejects out-of-range score", r.data?.error);

  // ---- Delete source; published scenario survives
  r = await call(`/api/sources/${src.id}`, null, "DELETE");
  const still = (await call(`/api/scenarios/${edited.id}`)).data;
  log(r.status === 200 && (await call(`/api/sources/${src.id}`)).status === 404 && still.status === "published", "Transcript deleted; published scenario kept", still.provenance.sourceId);

  // ---- Progress
  const prog = (await call("/api/progress")).data;
  log(prog.rows.length > 0 && /not sales/i.test(prog.note), "Progress groups comparable attempts and labels them practice-only", `${prog.rows.length} groups`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
