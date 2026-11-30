/**
 * Post-call evaluator.
 *
 * Both evaluators (Claude and rule-based) produce a raw result that passes through
 * finalizeEvaluation(), which is the single source of truth for:
 *  - schema validation and out-of-range rejection
 *  - evidence limited to real turn IDs
 *  - voice delivery forced to "insufficient evidence" without voice evidence
 *  - rubric caps (only if the approved rubric defines them)
 *  - totals recalculated in code, coverage label ("72/90 assessed points · voice delivery unassessed")
 */
import { z } from "zod";
import type { Attempt, CriterionId, CriterionResult, Evaluation, Playbook, Rubric, Scenario, Turn } from "./types";
import { CRITERION_ORDER } from "./rubric";
import { detectRepMoves, fmtMs, norm, words, anyMatch, questionClauses } from "./text";
import { MODELS, callTool, type ToolSpec } from "./ai";
import { findProposal } from "./customer";

export interface EvalContext {
  attempt: Attempt;
  scenario: Scenario;
  playbook: Playbook;
  rubric: Rubric;
}

const RawCriterion = z.object({
  id: z.string(),
  status: z.enum(["assessed", "insufficient_evidence", "not_applicable"]),
  points: z.number().nullable(),
  rationale: z.string().min(1),
  evidence: z.array(z.string()),
  try_instead: z.string(),
});
const RawEvaluation = z.object({
  criteria: z.array(RawCriterion),
  did_well: z.object({ text: z.string(), evidence: z.array(z.string()) }),
  practise_next: z.object({ text: z.string(), evidence: z.array(z.string()) }),
  flags: z.array(z.object({ flag_id: z.string(), turn_id: z.string(), note: z.string() })).default([]),
});
export type RawEvaluation = z.infer<typeof RawEvaluation>;

export class EvaluationValidationError extends Error {}

const STATUS_LABEL: Record<CriterionId, string> = {
  opening: "opening",
  discovery: "discovery",
  product: "product accuracy",
  objections: "objection handling",
  next_step: "next step",
  voice: "voice delivery",
};

/** A rep turn's timing is plausible only if it implies a human speaking rate (40–320 words/min). */
export function plausiblyTimed(t: Turn): boolean {
  if (t.speaker !== "rep" || t.startMs == null || t.endMs == null || t.endMs <= t.startMs) return false;
  const wpm = words(t.text) / ((t.endMs - t.startMs) / 60000);
  return wpm >= 40 && wpm <= 320;
}

export function voiceEvidenceUsable(a: Attempt): boolean {
  return a.channel === "voice" && a.voiceEvidence.available && a.voiceEvidence.quality !== "none" && a.turns.filter(plausiblyTimed).length >= 2;
}

export function finalizeEvaluation(raw: unknown, ctx: EvalContext, meta: { evaluator: "claude" | "offline"; model?: string }): Evaluation {
  const parsed = RawEvaluation.safeParse(raw);
  if (!parsed.success) throw new EvaluationValidationError("Evaluator output did not match the schema: " + parsed.error.issues[0]?.message);
  const r = parsed.data;
  const turnIds = new Set(ctx.attempt.turns.map((t) => t.id));
  const realIds = (ids: string[]) => Array.from(new Set(ids.filter((id) => turnIds.has(id))));
  const flagIds = new Set(ctx.playbook.prohibitedClaims.map((c) => c.id));

  const criteria: CriterionResult[] = [];
  for (const def of ctx.rubric.criteria) {
    const matches = r.criteria.filter((c) => c.id === def.id);
    if (matches.length !== 1) throw new EvaluationValidationError(`Criterion "${def.id}" must appear exactly once (found ${matches.length}).`);
    const c = matches[0];
    let status = c.status;
    let points = c.points;
    let rationale = c.rationale;
    const evidence = realIds(c.evidence);

    if (def.id === "voice" && !voiceEvidenceUsable(ctx.attempt) && status === "assessed") {
      status = "insufficient_evidence";
      rationale = "No reliable audio or timing evidence for this attempt, so voice delivery was not scored.";
    }
    if (status === "assessed") {
      if (points == null || !Number.isFinite(points)) throw new EvaluationValidationError(`Criterion "${def.id}" is assessed but has no points.`);
      if (points < 0 || points > def.maxPoints) throw new EvaluationValidationError(`Criterion "${def.id}" score ${points} is outside 0–${def.maxPoints}.`);
      if (evidence.length === 0) throw new EvaluationValidationError(`Criterion "${def.id}" is assessed without citing any real turn.`);
      points = Math.round(points * 2) / 2;
    } else {
      points = null;
    }
    const result: CriterionResult = {
      id: def.id,
      label: def.label,
      status,
      points,
      maxPoints: def.maxPoints,
      rationale,
      evidence,
      tryInstead: c.try_instead,
    };
    // Caps apply only when the approved rubric defines one and the flag was actually hit.
    for (const cap of ctx.rubric.caps) {
      if (cap.criterion !== def.id || status !== "assessed") continue;
      const hit = ctx.attempt.state.flagsHit.find((f) => f.flagId === cap.flagId);
      if (hit && (result.points ?? 0) > cap.maxPoints) {
        result.points = cap.maxPoints;
        result.capped = { maxPoints: cap.maxPoints, reason: cap.reason };
        if (!result.evidence.includes(hit.turnId)) result.evidence.push(hit.turnId);
      }
    }
    criteria.push(result);
  }

  const assessed = criteria.filter((c) => c.status === "assessed");
  const assessedPoints = assessed.reduce((sum, c) => sum + (c.points ?? 0), 0);
  const assessedMax = assessed.reduce((sum, c) => sum + c.maxPoints, 0);
  const unassessed = criteria.filter((c) => c.status === "insufficient_evidence").map((c) => `${STATUS_LABEL[c.id]} unassessed`);
  const na = criteria.filter((c) => c.status === "not_applicable").map((c) => `${STATUS_LABEL[c.id]} not applicable`);
  const coverageLabel = [`${fmtPts(assessedPoints)}/${assessedMax} assessed points`, ...unassessed, ...na].join(" · ");

  // Flags: deterministic hits are always included; evaluator-reported ones only with real turn ids and known flags.
  const flags = ctx.attempt.state.flagsHit.map((f) => ({ flagId: f.flagId, label: f.label, turnId: f.turnId, note: `Said: “${f.quote}”` }));
  for (const f of r.flags) {
    if (!flagIds.has(f.flag_id) || !turnIds.has(f.turn_id)) continue;
    if (flags.some((x) => x.flagId === f.flag_id && x.turnId === f.turn_id)) continue;
    const label = ctx.playbook.prohibitedClaims.find((c) => c.id === f.flag_id)!.label;
    flags.push({ flagId: f.flag_id, label, turnId: f.turn_id, note: f.note });
  }

  return {
    evaluator: meta.evaluator,
    model: meta.model,
    rubricId: ctx.rubric.id,
    rubricVersion: ctx.rubric.version,
    criteria,
    assessedPoints,
    assessedMax,
    coverageLabel,
    didWell: { text: r.did_well.text, evidence: realIds(r.did_well.evidence) },
    practiseNext: { text: r.practise_next.text, evidence: realIds(r.practise_next.evidence) },
    flags,
    createdAt: new Date().toISOString(),
  };
}

const fmtPts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// ---------------- Rule-based evaluator (Offline mode) ----------------

export function heuristicEvaluate(ctx: EvalContext): RawEvaluation {
  const { attempt, scenario, playbook } = ctx;
  const turns = attempt.turns;
  const repTurns = turns.filter((t) => t.speaker === "rep");
  const custTurns = turns.filter((t) => t.speaker === "customer");
  const st = attempt.state;
  const moves = new Map(repTurns.map((t) => [t.id, detectRepMoves(t.text, playbook)]));
  const firstReps = repTurns.slice(0, 2);
  const out: RawEvaluation["criteria"] = [];
  const nextCustomer = (id: string) => {
    const i = turns.findIndex((t) => t.id === id);
    return turns.slice(i + 1).find((t) => t.speaker === "customer");
  };

  // Opening (15)
  {
    const ids = firstReps.map((t) => t.id);
    if (!repTurns.length) {
      out.push({ id: "opening", status: "insufficient_evidence", points: null, rationale: "The rep did not speak.", evidence: [], try_instead: "" });
    } else {
      const o = st.opening;
      let pts = (o.introduced ? 4 : 0) + (o.company ? 4 : 0) + (o.inquiry ? 4 : 0) + (o.permission ? 3 : 0);
      const missing = [!o.introduced && "your name", !o.company && "the company", !o.inquiry && "the inquiry", !o.permission && "a time check"].filter(Boolean);
      const timed = !!scenario.customer.timeLimitSeconds;
      let extra = "";
      if (timed) {
        const firstPitchy = firstReps.some((t) => moves.get(t.id)!.pitchy);
        if (firstPitchy) {
          pts = Math.max(0, pts - 3);
          extra = " Launched into a pitch while the customer said they had 30 seconds.";
        }
        if (!o.permission && st.agreement?.type === "callback") {
          pts = Math.min(15, pts + 3);
          extra += " Handled the time limit by moving to a callback.";
        }
      }
      out.push({
        id: "opening",
        status: "assessed",
        points: Math.min(15, pts),
        rationale: (missing.length ? `Opening missed ${missing.join(", ")}.` : "Introduced self and company, referenced the inquiry and checked the time.") + extra,
        evidence: ids,
        try_instead: `“Hi, this is [your name] from ${playbook.company}. You'd enquired about ${scenario.product} — ${
          scenario.customer.timeLimitSeconds ? "I can do this in 30 seconds or call you later — which works?" : "is now a good time for two minutes?"
        }”`,
      });
    }
  }

  // Discovery (20)
  {
    const askable = scenario.customer.facts.filter((f) => f.disclosure === "on_ask");
    const found = askable.filter((f) => st.disclosedFactIds.includes(f.id));
    const criticalMissed = askable.filter((f) => f.critical && !st.disclosedFactIds.includes(f.id));
    const qTurns = repTurns.filter((t) => moves.get(t.id)!.question);
    if (repTurns.length < 2) {
      out.push({ id: "discovery", status: "insufficient_evidence", points: null, rationale: "Call too short to assess discovery.", evidence: repTurns.map((t) => t.id), try_instead: "" });
    } else {
      const ratio = askable.length ? found.length / askable.length : 1;
      let pts = Math.round(12 * ratio) + (qTurns.length >= 3 ? 3 : qTurns.length >= 1 ? 1 : 0);
      const confirmTurn = repTurns.find((t) => moves.get(t.id)!.confirms);
      if (confirmTurn) pts += 3;
      // Penalise re-asking for facts already given.
      let repeats = 0;
      const repeatIds: string[] = [];
      const unlocking = new Set(Object.values(st.factTurns));
      for (const t of qTurns) {
        // Play-backs and questions that uncovered something new are not repeats.
        if (moves.get(t.id)!.confirms || unlocking.has(t.id)) continue;
        for (const f of askable) {
          const disclosedAt = st.factTurns[f.id];
          if (disclosedAt && disclosedAt !== t.id && turns.findIndex((x) => x.id === disclosedAt) < turns.findIndex((x) => x.id === t.id) && f.triggers.length && anyMatch(questionClauses(t.text).join(" "), f.triggers)) {
            repeats++;
            repeatIds.push(t.id);
            break;
          }
        }
      }
      pts -= Math.min(4, repeats * 2);
      if (criticalMissed.length) pts = Math.min(pts, 12);
      pts = Math.max(0, Math.min(20, pts + 2));
      const evidence = [...found.map((f) => st.factTurns[f.id]).filter(Boolean), ...(confirmTurn ? [confirmTurn.id] : []), ...repeatIds];
      out.push({
        id: "discovery",
        status: "assessed",
        points: pts,
        rationale:
          `Uncovered ${found.length} of ${askable.length} private facts${found.length ? ` (${found.map((f) => f.label).join("; ")})` : ""}.` +
          (criticalMissed.length ? ` Missed: ${criticalMissed.map((f) => f.label).join("; ")}.` : "") +
          (confirmTurn ? " Confirmed understanding back to the customer." : " Never confirmed key constraints back to the customer.") +
          (repeats ? ` Asked for information the customer had already given (${repeats}×).` : ""),
        evidence: evidence.length ? evidence : qTurns.map((t) => t.id).slice(0, 3).concat(repTurns[0].id),
        try_instead: criticalMissed[0]
          ? `Ask about ${criticalMissed[0].askedAbout.toLowerCase()} before proposing a next step.`
          : "Play back what you heard: “So just to confirm — …, is that right?”",
      });
    }
  }

  // Product knowledge (15)
  {
    const flagHits = st.flagsHit;
    const productTalk = repTurns.filter((t) => words(t.text) >= 8 && !moves.get(t.id)!.question);
    if (!flagHits.length && productTalk.length === 0) {
      out.push({
        id: "product",
        status: "insufficient_evidence",
        points: null,
        rationale: "The rep made no product statements, so accuracy could not be judged.",
        evidence: [],
        try_instead: `Use an approved point: “${playbook.approvedClaims[0] ?? playbook.productFacts[0]}”`,
      });
    } else {
      let pts = 15;
      for (const f of flagHits) {
        const sev = playbook.prohibitedClaims.find((c) => c.id === f.flagId)?.severity;
        pts -= sev === "critical" ? 8 : 4;
      }
      // Unanswered customer questions: rep's next turn barely engages.
      let dodged = 0;
      const dodgedIds: string[] = [];
      for (const ct of custTurns) {
        if (!ct.text.includes("?")) continue;
        const i = turns.findIndex((t) => t.id === ct.id);
        const nextRep = turns.slice(i + 1).find((t) => t.speaker === "rep");
        if (nextRep && words(nextRep.text) < 4) {
          dodged++;
          dodgedIds.push(nextRep.id);
        }
      }
      pts -= Math.min(4, dodged * 2);
      const uncertainty = repTurns.find((t) => /(confirm|after the survey|depends|estimate|i'?ll check|i don'?t know|not sure|let me check|in writing|cost sheet)/.test(norm(t.text)));
      if (!uncertainty && flagHits.length === 0 && pts > 12) pts = 12;
      pts = Math.max(0, Math.min(15, pts));
      out.push({
        id: "product",
        status: "assessed",
        points: pts,
        rationale:
          (flagHits.length ? `Made claims the playbook does not support: ${flagHits.map((f) => f.label).join("; ")}.` : "No unsupported claims detected.") +
          (uncertainty ? " Communicated what can and can't be confirmed." : " Didn't signal what still needs confirming.") +
          (dodged ? ` Gave a minimal answer to ${dodged} customer question(s).` : ""),
        evidence: [...flagHits.map((f) => f.turnId), ...(uncertainty ? [uncertainty.id] : []), ...dodgedIds, ...productTalk.slice(0, 1).map((t) => t.id)],
        try_instead: flagHits.length
          ? `Replace the promise with the approved line: “${playbook.approvedClaims[0]}” and say what is confirmed after the survey/visit.`
          : `Say what you can confirm and what needs checking: “${playbook.pricingGuidance}”`,
      });
    }
  }

  // Objections (20)
  {
    const raised = scenario.customer.objections.filter((o) => st.raisedObjectionIds.includes(o.id));
    if (!raised.length) {
      out.push({ id: "objections", status: "not_applicable", points: null, rationale: "The customer did not raise an objection in this call.", evidence: [], try_instead: "" });
    } else {
      const resolved = raised.filter((o) => st.resolvedObjectionIds.includes(o.id));
      const raisedTurns = raised
        .map((o) => custTurns.find((t) => norm(t.text).includes(norm(o.text).slice(0, 25)))?.id)
        .filter(Boolean) as string[];
      const addressTurns = repTurns.filter((t) => raised.some((o) => anyMatch(t.text, o.addressedBy))).map((t) => t.id);
      const firstRaisedIdx = Math.min(...raisedTurns.map((id) => turns.findIndex((t) => t.id === id)).filter((i) => i >= 0), turns.length);
      const checked = repTurns.some((t) => moves.get(t.id)!.checksResolution && turns.findIndex((x) => x.id === t.id) > firstRaisedIdx);
      const preempted = resolved.filter((o) => !raisedTurns.length || !custTurns.some((t) => norm(t.text).includes(norm(o.text).slice(0, 25))));
      const pts = Math.round(20 * (resolved.length / raised.length) * (checked || preempted.length === resolved.length ? 1 : 0.8));
      out.push({
        id: "objections",
        status: "assessed",
        points: pts,
        rationale:
          `${resolved.length} of ${raised.length} objection(s) resolved (${raised.map((o) => o.concern).join("; ")}).` +
          (preempted.length && preempted.length === resolved.length
            ? " Addressed the concern before the customer had to raise it."
            : checked
              ? " Checked the concern was resolved before moving on."
              : " Did not check whether the concern was resolved."),
        evidence: [...raisedTurns, ...addressTurns].length ? [...raisedTurns, ...addressTurns] : [repTurns[0].id],
        try_instead:
          resolved.length < raised.length
            ? `Name the real concern first: “It sounds like the worry is ${raised.find((o) => !resolved.includes(o))!.concern.toLowerCase()} — can I explain?”`
            : "After answering, check: “Does that address the concern?”",
      });
    }
  }

  // Next step (20)
  {
    const ag = st.agreement;
    const rule = ag ? scenario.outcomes.find((o) => o.type === ag.type) : undefined;
    const proposals = repTurns.filter((t) => !!findProposal(t.text, scenario));
    let pts = 0;
    let rationale = "";
    const evidence: string[] = [];
    if (ag && rule) {
      pts = Math.round(20 * rule.quality);
      evidence.push(ag.turnId);
      const afterAg = turns.slice(turns.findIndex((t) => t.id === ag.turnId) - 1);
      const timing = afterAg.some(
        (t) => t.speaker === "rep" && /(\d{1,2}(:\d{2})?\s?(am|pm)|o'?clock|morning|evening|tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|i('ll| will) (call|send|check|whatsapp|email|share))/.test(norm(t.text)),
      ) || /(\d|morning|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)/.test(norm(ag.detail));
      if (!timing) pts = Math.max(0, pts - 3);
      rationale = `Customer agreed to a ${ag.type.replace("_", " ")}${rule.type === scenario.bestOutcome ? ", which fits the facts of this call" : `; the facts pointed to a ${scenario.bestOutcome.replace("_", " ")}`}.${timing ? " Timing/owner confirmed." : " Timing or owner not confirmed."}`;
    } else if (st.pushbacks.length) {
      pts = 3;
      evidence.push(...st.pushbacks.map((p) => p.turnId));
      rationale = "Proposed a next step the customer pushed back on, and no agreement was reached.";
    } else if (proposals.length) {
      pts = 2;
      evidence.push(...proposals.map((t) => t.id));
      rationale = "Mentioned a next step but never got the customer's agreement.";
    } else {
      pts = 0;
      evidence.push(repTurns[repTurns.length - 1]?.id ?? "");
      rationale = "No next step was proposed.";
    }
    const rn = attempt.repNextStep;
    if (rn && (!ag || rn.type !== ag.type)) {
      pts = Math.max(0, pts - 4);
      rationale += ` You recorded a ${rn.type.replace("_", " ")}, but the customer ${ag ? `agreed to a ${ag.type.replace("_", " ")}` : "did not agree to one"}.`;
    }
    const best = scenario.outcomes.find((o) => o.type === scenario.bestOutcome)!;
    out.push({
      id: "next_step",
      status: repTurns.length ? "assessed" : "insufficient_evidence",
      points: repTurns.length ? pts : null,
      rationale,
      evidence: evidence.filter(Boolean),
      try_instead: `Aim for a ${best.type.replace("_", " ")}: ${best.description} Confirm the time and who does what.`,
    });
  }

  // Voice delivery (10)
  {
    if (!voiceEvidenceUsable(attempt)) {
      out.push({
        id: "voice",
        status: "insufficient_evidence",
        points: null,
        rationale: "No reliable audio or timing evidence for this attempt.",
        evidence: [],
        try_instead: "Practise this scenario by voice to get delivery feedback.",
      });
    } else {
      const timed = repTurns.filter(plausiblyTimed);
      const dropped = repTurns.filter((t) => t.startMs != null).length - timed.length;
      const wpm = timed.map((t) => words(t.text) / ((t.endMs! - t.startMs!) / 60000)).sort((a, b) => a - b);
      const median = wpm[Math.floor(wpm.length / 2)] ?? 0;
      const interruptions = custTurns.filter((t) => t.interrupted);
      const longTurns = timed.filter((t) => t.endMs! - t.startMs! > 40000);
      const conf = repTurns.map((t) => t.confidence).filter((c): c is number => c != null && c > 0);
      const avgConf = conf.length ? conf.reduce((a, b) => a + b, 0) / conf.length : null;
      let pts = 0;
      pts += median >= 100 && median <= 180 ? 4 : median > 0 ? 2 : 1;
      pts += interruptions.length <= 1 ? 3 : interruptions.length <= 3 ? 2 : 1;
      pts += longTurns.length ? 0 : 1;
      pts += avgConf == null ? 1 : avgConf >= 0.75 ? 2 : 1;
      out.push({
        id: "voice",
        status: "assessed",
        points: Math.min(10, pts),
        rationale: `Median pace ≈ ${Math.round(median)} words/min (approximate browser timing${dropped ? `; ${dropped} turn(s) with implausible timing excluded` : ""}). ${interruptions.length} interruption(s) of the customer. ${
          longTurns.length ? `${longTurns.length} turn(s) over 40 seconds.` : "No monologues over 40 seconds."
        } ${avgConf == null ? "Recognition confidence unavailable." : `Speech recognised with ${Math.round(avgConf * 100)}% average confidence.`}`,
        evidence: [...timed.slice(0, 3).map((t) => t.id), ...interruptions.map((t) => t.id)],
        try_instead: median > 180 ? "Slow down slightly and pause after questions so the customer can answer." : interruptions.length > 1 ? "Let the customer finish before you respond." : "Keep turns short and pause after each question.",
      });
    }
  }

  // Strength and practise-next
  const assessed = out.filter((c) => c.status === "assessed");
  const max = (id: string) => ctx.rubric.criteria.find((c) => c.id === id)!.maxPoints;
  const ratio = (c: (typeof out)[number]) => (c.points ?? 0) / max(c.id);
  const best = [...assessed].sort((a, b) => ratio(b) - ratio(a))[0];
  const target = assessed.find((c) => c.id === scenario.targetSkill && ratio(c) < 0.75);
  const worst = target ?? [...assessed].sort((a, b) => ratio(a) - ratio(b))[0];
  const label = (id: string) => ctx.rubric.criteria.find((c) => c.id === id)!.label;
  return {
    criteria: out,
    did_well: best ? { text: `${label(best.id)}: ${best.rationale}`, evidence: best.evidence.slice(0, 2) } : { text: "Completed the call.", evidence: [] },
    practise_next: worst ? { text: `${label(worst.id)} — ${worst.try_instead}`, evidence: worst.evidence.slice(0, 2) } : { text: "Try a harder variant.", evidence: [] },
    flags: [],
  };
}

// ---------------- Claude evaluator ----------------

const EVAL_TOOL: ToolSpec = {
  name: "submit_evaluation",
  description: "Submit the rubric evaluation for this practice call.",
  input_schema: {
    type: "object",
    properties: {
      criteria: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", enum: CRITERION_ORDER },
            status: { type: "string", enum: ["assessed", "insufficient_evidence", "not_applicable"] },
            points: { type: ["number", "null"] },
            rationale: { type: "string", description: "1-2 sentences anchored to observable behaviour." },
            evidence: { type: "array", items: { type: "string" }, description: "Turn IDs like T3 that support the score." },
            try_instead: { type: "string", description: "One concrete thing the rep could say or do differently." },
          },
          required: ["id", "status", "points", "rationale", "evidence", "try_instead"],
        },
      },
      did_well: { type: "object", properties: { text: { type: "string" }, evidence: { type: "array", items: { type: "string" } } }, required: ["text", "evidence"] },
      practise_next: { type: "object", properties: { text: { type: "string" }, evidence: { type: "array", items: { type: "string" } } }, required: ["text", "evidence"] },
      flags: {
        type: "array",
        items: { type: "object", properties: { flag_id: { type: "string" }, turn_id: { type: "string" }, note: { type: "string" } }, required: ["flag_id", "turn_id", "note"] },
      },
    },
    required: ["criteria", "did_well", "practise_next", "flags"],
  },
};

function transcriptText(turns: Turn[]): string {
  return turns
    .map((t) => `[${t.id}] ${t.speaker.toUpperCase()} ${t.startMs != null ? `${fmtMs(t.startMs)}–${fmtMs(t.endMs)}` : ""}${t.interrupted ? " (cut off by rep)" : ""}: ${t.text}`)
    .join("\n");
}

export async function claudeEvaluate(ctx: EvalContext): Promise<RawEvaluation> {
  const { attempt, scenario, playbook, rubric } = ctx;
  const st = attempt.state;
  const voiceOk = voiceEvidenceUsable(attempt);
  const system = `You are a strict, fair sales-call evaluator for GrowthAspire. You score a PRACTICE call against an approved rubric.
Rules:
- Anchor every score to observable behaviour in the transcript. Full credit = demonstrated. Partial = incomplete. Zero = missed or contradicted when there was a fair opportunity.
- Cite only real turn IDs from the transcript (e.g. T3). Every assessed criterion needs at least one.
- The approved playbook is the source of truth for product accuracy.
- Next-step credit depends on facts established and the CUSTOMER's actual response. A rep saying "I've booked you" is not agreement. A qualified deferral can score higher than an unqualified booking.
- Voice delivery: ${voiceOk ? "assess only intelligibility, pace, turn-taking and interruptions from the timing data. Timings are approximate browser measurements." : "there is NO usable voice evidence for this attempt. Return status insufficient_evidence and points null."} Never infer confidence, emotion, competence or anything else from accent or voice characteristics.
- Use not_applicable only when the situation never arose (e.g. no objection was raised).
- Do not apply score caps yourself; the system applies approved caps.`;

  const user = `RUBRIC (${rubric.name}):
${rubric.criteria.map((c) => `- ${c.id} (max ${c.maxPoints}): ${c.label}. ${c.description}`).join("\n")}

APPROVED PLAYBOOK — ${playbook.company}, ${playbook.product}
Facts: ${playbook.productFacts.join(" | ")}
Approved claims: ${playbook.approvedClaims.join(" | ")}
Pricing guidance: ${playbook.pricingGuidance}
Required disclosures: ${playbook.requiredDisclosures.map((d) => `${d.label}${d.exactWording ? ` (exact wording: "${d.exactWording}")` : ""}`).join(" | ")}
Script behaviours: ${playbook.scriptBehaviours.map((b) => b.label + (b.exactWording ? ` (exact: "${b.exactWording}")` : "")).join(" | ")}
Prohibited claims (ids): ${playbook.prohibitedClaims.map((c) => `${c.id}=${c.label}`).join(" | ")}

SCENARIO: ${scenario.title}. Objective: ${scenario.callObjective}. Best outcome: ${scenario.bestOutcome}.
${scenario.customer.timeLimitSeconds ? "This is a busy-customer scenario with a strict time limit." : ""}
Private facts the rep could uncover: ${scenario.customer.facts.filter((f) => f.disclosure === "on_ask").map((f) => `${f.id} (${f.label})`).join("; ")}
Outcome rules: ${scenario.outcomes.map((o) => `${o.type}: ${o.description}`).join(" | ")}

CALL LEDGER (tracked by the system):
- Facts disclosed: ${st.disclosedFactIds.join(", ") || "none"}
- Objections raised: ${st.raisedObjectionIds.join(", ") || "none"}; resolved: ${st.resolvedObjectionIds.join(", ") || "none"}
- Customer agreement: ${st.agreement ? `${st.agreement.type} at ${st.agreement.turnId}: "${st.agreement.detail}"` : "NONE"}
- Customer pushbacks: ${st.pushbacks.map((p) => `${p.turnId}: ${p.reason}`).join("; ") || "none"}
- Prohibited claims detected: ${st.flagsHit.map((f) => `${f.flagId} at ${f.turnId} ("${f.quote}")`).join("; ") || "none"}
- Rep's recorded next step: ${attempt.repNextStep ? `${attempt.repNextStep.type} — ${attempt.repNextStep.detail}. Rationale: ${attempt.repNextStep.rationale}` : "not provided"}
- Channel: ${attempt.channel}. Voice evidence: ${voiceOk ? `${attempt.voiceEvidence.quality} timings for ${attempt.voiceEvidence.timedRepTurns} rep turns` : "none"}

TRANSCRIPT:
${transcriptText(attempt.turns)}

Evaluate all six criteria exactly once each, then one thing done well and one specific behaviour to practise next.`;

  return callTool<RawEvaluation>({
    model: MODELS.evaluator,
    system,
    messages: [{ role: "user", content: user }],
    tool: EVAL_TOOL,
    maxTokens: 2500,
    timeoutMs: 60000,
  });
}

/** Run the evaluator for the current mode, with one retry on invalid output, falling back to the rule-based evaluator only in offline mode. */
export async function evaluate(ctx: EvalContext, mode: "claude" | "offline"): Promise<Evaluation> {
  if (mode === "offline") return finalizeEvaluation(heuristicEvaluate(ctx), ctx, { evaluator: "offline" });
  let lastErr: unknown;
  for (let i = 0; i < 2; i++) {
    try {
      const raw = await claudeEvaluate(ctx);
      return finalizeEvaluation(raw, ctx, { evaluator: "claude", model: MODELS.evaluator });
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Evaluation failed");
}
