/**
 * Detailing engine: the simulated doctor + the detailing scorer.
 *
 * Judgement (what was covered, how the MR adapted) comes from Claude or the offline checker.
 * Points, the number check, the compliance gate and totals are always computed here, in code.
 */
import { LANGUAGES, type Language } from "./types";
import { z } from "zod";
import type { Turn } from "../types";
import { norm, words, isQuestion, splitClauses, fmtMs } from "../text";
import { MODELS, callTool, type ToolSpec } from "../ai";
import type {
  DetailingAttempt,
  DetailingBrand,
  DetailingEvaluation,
  DoctorState,
  DoctorStyle,
  Situation,
  StepResult,
  KeyPoint,
} from "./types";
import { READY_THRESHOLD } from "./types";
import { getSituation, getStyle } from "./seed";

// ---------------------------------------------------------------- helpers

const rx = (p: string) => {
  try {
    return new RegExp(p, "i");
  } catch {
    return new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
};
const hit = (text: string, cues: string[]) => cues.some((c) => rx(c).test(norm(text)));
const repTurns = (turns: Turn[]) => turns.filter((t) => t.speaker === "rep");
const NEGATION = /(can'?t|cannot|can not|won'?t|wouldn'?t|don'?t|do not|not|never|no one can|nobody can|unable to|isn'?t|aren'?t)\s+(\w+\s+){0,3}$/;

export function initialDoctorState(): DoctorState {
  return { needsMet: [], questionsAsked: [], situationRaised: false, situationHandled: false, agreement: null, pushbacks: [], ended: false };
}

// ---------------------------------------------------------------- offline coverage / flags / numbers

export function offlineCoverage(brand: DetailingBrand, turns: Turn[]): StepResult[] {
  const reps = repTurns(turns);
  return brand.steps.map((step) => {
    const kps = step.keyPoints.map((kp) => {
      const t = reps.find((r) => (kp.exactWording ? norm(r.text).includes(norm(kp.exactWording)) : hit(r.text, kp.cues)));
      return { id: kp.id, text: kp.text, status: (t ? "covered" : "missed") as "covered" | "missed", turnId: t?.id ?? null, note: t ? "" : "Not heard" };
    });
    const covered = kps.filter((k) => k.status === "covered").length;
    const status: StepResult["status"] = covered === kps.length ? "covered" : covered === 0 ? "missed" : "partial";
    const firstIdx = Math.min(...kps.map((k) => (k.turnId ? turns.findIndex((t) => t.id === k.turnId) : Infinity)));
    return { stepId: step.id, label: step.label, status, keyPoints: kps, firstTurnId: Number.isFinite(firstIdx) ? turns[firstIdx].id : null };
  });
}

export interface Flag {
  kind: "prohibited" | "misquote" | "unverified";
  label: string;
  turnId: string;
  quote: string;
  critical: boolean;
}

export function prohibitedFlags(brand: DetailingBrand, turns: Turn[]): Flag[] {
  const out: Flag[] = [];
  for (const t of repTurns(turns)) {
    const text = norm(t.text);
    for (const p of brand.prohibited) {
      for (const pat of p.patterns) {
        const re = new RegExp(rx(pat).source, "gi");
        let m: RegExpExecArray | null;
        let found: string | null = null;
        while ((m = re.exec(text))) {
          if (!NEGATION.test(text.slice(Math.max(0, m.index - 25), m.index))) {
            found = m[0];
            break;
          }
          if (!m[0].length) re.lastIndex++;
        }
        if (found) {
          out.push({ kind: p.id === "price-quote" ? "unverified" : "prohibited", label: p.label, turnId: t.id, quote: found, critical: p.severity === "critical" });
          break;
        }
      }
    }
  }
  return out;
}

const UNIT_RX: Record<string, string> = {
  percent: "(\\d+(?:\\.\\d+)?)\\s?(?:%|percent|per cent)",
  patients: "(\\d+)\\s?(?:patients|people|subjects)",
  weeks: "(\\d+)\\s?weeks?",
  minutes: "(\\d+)\\s?(?:minutes?|mins?)",
};
const WORD_NUM: Record<string, string> = {
  "one hundred": "100", hundred: "100", "ninety seven": "97", "ninety-seven": "97", "ninety four": "94", "ninety-four": "94",
  "thirty three": "33", "thirty-three": "33", "two and a half": "2.5", "two point five": "2.5", three: "3", six: "6", two: "2", four: "4", five: "5", one: "1",
};
function numerals(s: string): string {
  let t = s;
  for (const [w, n] of Object.entries(WORD_NUM).sort((a, b) => b[0].length - a[0].length)) t = t.replace(new RegExp(`\\b${w}\\b`, "gi"), n);
  return t;
}

/** A number said in the context of an approved fact must match the approved value. */
export function numberFlags(brand: DetailingBrand, turns: Turn[]): Flag[] {
  const out: Flag[] = [];
  for (const t of repTurns(turns)) {
    for (const clause of splitClauses(numerals(norm(t.text)))) {
      for (const f of brand.numbers) {
        if (!rx(f.context).test(clause)) continue;
        const re = new RegExp(UNIT_RX[f.unit], "gi");
        let m: RegExpExecArray | null;
        while ((m = re.exec(clause))) {
          const v = parseFloat(m[1]);
          // Only judge numbers near this fact's own context words.
          const near = clause.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60);
          if (!rx(f.context).test(near)) continue;
          // A value that is correct for a different fact in the same clause isn't a misquote.
          const okElsewhere = brand.numbers.some((g) => g.unit === f.unit && g.allowed.includes(v) && rx(g.context).test(near));
          if (!f.allowed.includes(v) && !okElsewhere && !out.some((x) => x.turnId === t.id && x.quote === m![0])) {
            out.push({ kind: "misquote", label: `${f.label}: said ${m[0]}, approved ${f.allowed.join(" or ")}${f.unit === "percent" ? "%" : ` ${f.unit}`}`, turnId: t.id, quote: m[0], critical: true });
          }
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- style checks

interface StyleCheckDef {
  id: string;
  label: string;
  test: (ctx: { turns: Turn[]; reps: Turn[]; cov: StepResult[]; flags: Flag[] }) => Turn | null;
}

const kpTurn = (cov: StepResult[], id: string) => cov.flatMap((s) => s.keyPoints).find((k) => k.id === id && k.turnId)?.turnId ?? null;
const firstReps = (reps: Turn[], n: number) => reps.slice(0, n);
const findRep = (reps: Turn[], cues: string[]) => reps.find((r) => hit(r.text, cues)) ?? null;
const NOVELTY = ["360", "three sixty", "reach the unreachable", "nozzle", "\\bnew\\b", "novel", "unique", "spray format", "first"];
const STUDY = ["\\b33\\b", "thirty[- ]?three", "\\bpms\\b", "study", "\\b97\\b", "\\b94\\b", "ninety[- ]?(seven|four)"];
/** An actual ask for the business — not a question about which patients would suit. */
const CLOSE = [
  "prescribe",
  "prescription",
  "can i expect",
  "would you( kindly| please)? (try|consider|prescribe|use|start)",
  "(please|kindly) (try|consider|start|prescribe|use)",
  "(in|for) your next (patient|few patients|\\d+ patients|back)",
  "leave (a few |some )?samples",
  "(try|start) it in",
];
const COMFORT = ["mess", "stain", "clothes", "reach", "quick[- ]?dry", "comfortab", "easy", "convenien", "dries"];
const PRESSURE = ["\\btoday itself\\b", "right now", "immediately", "you must", "have to prescribe"];

export const STYLE_CHECKS: Record<string, StyleCheckDef[]> = {
  autocrat: [
    { id: "a-key-first", label: "Led with the key point in the first two turns", test: ({ reps }) => firstReps(reps, 2).find((r) => hit(r.text, ["rega ?bpo", ...NOVELTY]) && words(r.text) <= 60) ?? null },
    { id: "a-one-fact", label: "Used one strong fact", test: ({ reps }) => findRep(reps, [...STUDY, "360", "(2|two) minutes"]) },
    { id: "a-brief", label: "Kept every turn brief (60 words or fewer)", test: ({ reps }) => (reps.length && reps.every((r) => words(r.text) <= 60) ? reps[reps.length - 1] : null) },
    { id: "a-direct-close", label: "Asked a direct close", test: ({ reps }) => findRep(reps, CLOSE) },
  ],
  analyzer: [
    { id: "n-evidence-early", label: "Brought in the evidence early", test: ({ reps }) => firstReps(reps, 4).find((r) => hit(r.text, STUDY)) ?? null },
    { id: "n-accurate", label: "Quoted study numbers accurately", test: ({ reps, flags }) => (flags.some((f) => f.kind === "misquote") ? null : reps.find((r) => hit(r.text, ["\\b97\\b", "\\b94\\b", "\\b100\\b", "ninety", "hundred"])) ?? null) },
    { id: "n-mechanism", label: "Explained the mechanism of the ingredients", test: ({ cov }) => { const ids = ["sa", "pad", "bpo", "panthenol"].map((k) => kpTurn(cov, k)).filter(Boolean); return ids.length >= 3 ? ({ id: ids[0] } as Turn) : null; } },
    { id: "n-time", label: "Gave time to decide (no pressure)", test: ({ reps }) => { const c = findRep(reps, CLOSE); return c && !reps.some((r) => hit(r.text, PRESSURE)) ? c : null; } },
  ],
  socializer: [
    { id: "s-rapport", label: "Built rapport briefly", test: ({ reps }) => firstReps(reps, 2).find((r) => hit(r.text, ["how are you", "hope you", "thank you", "thanks", "nice to", "good to see", "how have you been"])) ?? null },
    { id: "s-ask-patient", label: "Asked about the patients' difficulty", test: ({ reps }) => reps.find((r) => isQuestion(r.text) && hit(r.text, ["patient", "difficult", "struggl", "experience", "problem", "face"])) ?? null },
    { id: "s-comfort", label: "Explained the practical comfort benefit", test: ({ reps }) => findRep(reps, COMFORT) },
    { id: "s-polite-close", label: "Closed politely", test: ({ reps }) => reps.find((r) => hit(r.text, CLOSE) && hit(r.text, ["please", "kindly", "if you", "would you", "may i"])) ?? null },
  ],
  persuader: [
    { id: "p-new-first", label: "Opened with what is new", test: ({ reps }) => firstReps(reps, 3).find((r) => hit(r.text, NOVELTY)) ?? null },
    { id: "p-opinion", label: "Asked the doctor's opinion", test: ({ reps }) => reps.find((r) => isQuestion(r.text) && hit(r.text, ["what do you think", "your (opinion|view|experience|thoughts)", "which (patients|type of patients) would you", "how do you see", "what('s| is) your take"])) ?? null },
    { id: "p-proof", label: "Backed the novelty with proof", test: ({ reps }) => findRep(reps, STUDY) },
    { id: "p-try-review", label: "Asked for a trial and a review", test: ({ reps }) => findRep(reps, ["sample", "trial", "try", "review", "feedback", "let me know how"]) },
  ],
};

// ---------------------------------------------------------------- delivery

const FILLERS = /\b(um+|uh+|er+|erm|aah*|hmm+|basically|you know|like i said|actually actually)\b/g;

export function deliveryMetrics(turns: Turn[], channel: "voice" | "typed", english = true) {
  const reps = repTurns(turns);
  const w = reps.reduce((n, r) => n + words(r.text), 0);
  const fillers = reps.reduce((n, r) => n + (norm(r.text).match(FILLERS)?.length ?? 0), 0);
  const timed = reps.filter((r) => r.startMs != null && r.endMs != null && r.endMs > r.startMs);
  // Indian languages pack more into each word, so fewer words a minute is still normal speech.
  const plausible = timed.filter((r) => { const wpm = words(r.text) / ((r.endMs! - r.startMs!) / 60000); return wpm >= (english ? 40 : 15) && wpm <= 320; });
  if (channel !== "voice" || plausible.length < 2) {
    return { talkSeconds: null, wordsPerMinute: null, longPauses: null, fillersPer100: w ? Math.round((fillers / w) * 1000) / 10 : null, words: w, usable: false };
  }
  const talkMs = plausible.reduce((n, r) => n + (r.endMs! - r.startMs!), 0);
  const pw = plausible.reduce((n, r) => n + words(r.text), 0);
  // Long pauses: silences over 3 s between consecutive MR segments with no doctor turn between.
  let longPauses = 0;
  for (let i = 1; i < turns.length; i++) {
    const a = turns[i - 1], b = turns[i];
    if (a.speaker === "rep" && b.speaker === "rep" && a.endMs != null && b.startMs != null && b.startMs - a.endMs > 3000) longPauses++;
  }
  return { talkSeconds: Math.round(talkMs / 1000), wordsPerMinute: Math.round(pw / (talkMs / 60000)), longPauses, fillersPer100: w ? Math.round((fillers / w) * 1000) / 10 : 0, words: w, usable: true };
}

// ---------------------------------------------------------------- scoring (code only)

export interface Judgement {
  steps: StepResult[];
  styleChecks: { id: string; label: string; met: boolean; turnId: string | null }[];
  extraFlags: Flag[];
  didWell?: string;
  practiseNext?: string;
}

const LABELS: Record<string, string> = {
  coverage: "Key-message coverage",
  structure: "Detailing structure and flow",
  fidelity: "Script fidelity and compliance",
  style: "Adapting to the doctor",
  delivery: "Delivery",
};

/** Longest run of steps in script order; the rest were delivered out of order. */
function outOfOrder(brand: DetailingBrand, steps: StepResult[], turns: Turn[]): string[] {
  const seq = brand.steps
    .map((s, i) => ({ id: s.id, i, at: steps.find((r) => r.stepId === s.id)?.firstTurnId }))
    .filter((x) => x.at)
    .map((x) => ({ ...x, pos: turns.findIndex((t) => t.id === x.at) }))
    .sort((a, b) => a.pos - b.pos || a.i - b.i);
  // LIS over script index
  const n = seq.length;
  const best = Array(n).fill(1), prev = Array(n).fill(-1);
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (seq.at(j)!.i <= seq.at(i)!.i && best.at(j)! + 1 > best.at(i)!) { best.splice(i, 1, best.at(j)! + 1); prev.splice(i, 1, j); }
  let k = best.indexOf(Math.max(0, ...best));
  const keep = new Set<string>();
  while (k >= 0) { keep.add(seq.at(k)!.id); k = prev.at(k)!; }
  return seq.filter((x) => !keep.has(x.id)).map((x) => x.id);
}

export function scoreDetailing(attempt: DetailingAttempt, brand: DetailingBrand, j: Judgement, meta: { evaluator: "claude" | "offline"; model?: string }): DetailingEvaluation {
  const turns = attempt.turns;
  const reps = repTurns(turns);
  const turnIds = new Set(turns.map((t) => t.id));
  const real = (id: string | null) => (id && turnIds.has(id) ? id : null);

  // Normalise judgement against the brand (unknown ids dropped, missing ones = missed).
  const steps: StepResult[] = brand.steps.map((s) => {
    const r = j.steps.find((x) => x.stepId === s.id);
    const kps = s.keyPoints.map((kp) => {
      const k = r?.keyPoints.find((x) => x.id === kp.id);
      const turnId = real(k?.turnId ?? null);
      const status = k && turnId ? k.status : "missed";
      return { id: kp.id, text: kp.text, status, turnId: status === "missed" ? null : turnId, note: k?.note ?? "" };
    });
    const c = kps.filter((k) => k.status === "covered").length, p = kps.filter((k) => k.status === "partial").length;
    const status: StepResult["status"] = c === kps.length ? "covered" : c + p === 0 ? "missed" : "partial";
    const idxs = kps.map((k) => (k.turnId ? turns.findIndex((t) => t.id === k.turnId) : Infinity));
    const first = Math.min(...idxs);
    return { stepId: s.id, label: s.label, status, keyPoints: kps, firstTurnId: Number.isFinite(first) ? turns[first].id : null };
  });

  // Flags: code-detected always; model-reported ones only with a real turn.
  const flags: Flag[] = [...prohibitedFlags(brand, turns), ...numberFlags(brand, turns)];
  for (const f of j.extraFlags) if (real(f.turnId) && !flags.some((x) => x.turnId === f.turnId && x.label === f.label)) flags.push(f);
  const critical = flags.filter((f) => f.critical);
  const compliancePassed = critical.length === 0;

  const allKps: (KeyPoint & { stepId: string })[] = brand.steps.flatMap((s) => s.keyPoints.map((k) => ({ ...k, stepId: s.id })));
  const totalW = allKps.reduce((n, k) => n + k.weight, 0);
  const gotW = allKps.reduce((n, k) => {
    const st = steps.find((s) => s.stepId === k.stepId)!.keyPoints.find((x) => x.id === k.id)!.status;
    return n + (st === "covered" ? k.weight : st === "partial" ? k.weight / 2 : 0);
  }, 0);
  const missedMandatory = allKps.filter((k) => k.mandatory && steps.find((s) => s.stepId === k.stepId)!.keyPoints.find((x) => x.id === k.id)!.status === "missed");

  const crit: DetailingEvaluation["criteria"] = [];
  const enough = reps.length > 0 && reps.reduce((n, r) => n + words(r.text), 0) >= 15;

  // Coverage (30)
  {
    const pts = enough ? Math.round((30 * gotW) / totalW * 2) / 2 : null;
    const ev = steps.flatMap((s) => s.keyPoints.map((k) => k.turnId)).filter(Boolean) as string[];
    crit.push({
      id: "coverage", label: LABELS.coverage, status: enough ? "assessed" : "insufficient_evidence", points: pts, maxPoints: 30,
      rationale: enough
        ? `Delivered ${Math.round((100 * gotW) / totalW)}% of the weighted key messages.${missedMandatory.length ? ` Missed mandatory: ${missedMandatory.map((k) => k.text.split(/[;:,]/)[0]).slice(0, 4).join("; ")}.` : " Every mandatory message was delivered."}`
        : "Too little was said to judge coverage.",
      evidence: Array.from(new Set(ev)).slice(0, 8),
      tryInstead: missedMandatory[0] ? `Add: “${brand.steps.find((s) => s.id === missedMandatory[0].stepId)!.script.find((l) => hit(l, missedMandatory[0].cues)) ?? missedMandatory[0].text}”` : "Keep every mandatory message in; trim only the optional ones when time is short.",
    });
  }

  // Structure (20)
  const ooo = outOfOrder(brand, steps, turns);
  {
    const deliveredSteps = steps.filter((s) => s.status !== "missed");
    const firstRep = reps[0];
    const openingOk = !!firstRep && !!steps[0]?.keyPoints.some((k) => k.turnId === firstRep.id);
    const closeStep = steps.find((s) => s.stepId === brand.steps.at(-1)!.id)!;
    const closeTurn = closeStep.keyPoints.find((k) => k.status !== "missed")?.turnId;
    const lastContentIdx = Math.max(...steps.filter((s) => s.stepId !== closeStep.stepId).flatMap((s) => s.keyPoints.map((k) => (k.turnId ? turns.findIndex((t) => t.id === k.turnId) : -1))));
    const closeOk = !!closeTurn && turns.findIndex((t) => t.id === closeTurn) >= lastContentIdx;
    // Order only earns credit in proportion to how much of the flow was actually delivered.
    const orderPts = deliveredSteps.length ? 12 * (1 - ooo.length / deliveredSteps.length) * (deliveredSteps.length / brand.steps.length) : 0;
    const pts = enough ? Math.round((orderPts + (openingOk ? 3 : 0) + (closeOk ? 5 : 0)) * 2) / 2 : null;
    crit.push({
      id: "structure", label: LABELS.structure, status: enough ? "assessed" : "insufficient_evidence", points: pts, maxPoints: 20,
      rationale: enough
        ? `${ooo.length ? `Out of order: ${ooo.map((id) => brand.steps.find((s) => s.id === id)!.label).join(", ")}.` : "Steps followed the approved order."} ${openingOk ? "Opened properly." : "Didn't open with a greeting."} ${closeOk ? "Closed with the prescription ask." : "No clear close at the end."}`
        : "Too little was said to judge structure.",
      evidence: [firstRep?.id, closeTurn, ...ooo.map((id) => steps.find((s) => s.stepId === id)!.firstTurnId)].filter((x): x is string => !!x),
      tryInstead: ooo.length ? `Follow the flow: ${brand.steps.map((s) => s.label.split(":")[0]).join(" → ")}.` : !closeOk ? `End with the ask: “${brand.steps.at(-1)!.script[0]}”` : "Keep the same flow; tighten the transitions.",
    });
  }

  // Fidelity (15) + gate
  {
    let pts = 15;
    for (const f of flags) pts -= f.kind === "misquote" ? 5 : f.critical ? 8 : 3;
    pts = Math.max(0, pts);
    crit.push({
      id: "fidelity", label: LABELS.fidelity, status: enough ? "assessed" : "insufficient_evidence", points: enough ? pts : null, maxPoints: 15,
      rationale: !flags.length ? "Stayed within the approved script; every number matched the visual aid." : `${flags.length} issue(s): ${flags.map((f) => f.label).join("; ")}.${compliancePassed ? "" : " This blocks submission."}`,
      evidence: flags.map((f) => f.turnId),
      tryInstead: flags[0] ? (flags[0].kind === "misquote" ? "Quote the study numbers exactly as on the visual aid: 97% papules & pustules, 94% comedones, 97% no clogged pores, 100% no erythema." : flags[0].kind === "unverified" ? "Don't quote a price; offer to share the MRP from the current price list." : "Use only approved claims; tie safety statements to the study (“100% of patients reported no erythema”).") : "Keep quoting the visual aid word for word on numbers.",
    });
  }

  // Style (10)
  const style = attempt.styleId ? getStyle(attempt.styleId) : undefined;
  const checks = (attempt.mode === "doctor" && style ? STYLE_CHECKS[style.id] : []).map((def) => {
    const m = j.styleChecks.find((c) => c.id === def.id);
    const turnId = real(m?.turnId ?? null);
    return { id: def.id, label: def.label, met: !!m?.met && !!turnId, turnId };
  });
  if (attempt.mode !== "doctor" || !style) {
    crit.push({ id: "style", label: LABELS.style, status: "not_applicable", points: null, maxPoints: 10, rationale: "Solo run-through: no doctor to adapt to.", evidence: [], tryInstead: "" });
  } else {
    const met = checks.filter((c) => c.met);
    let pts = 10 * (met.length / checks.length);
    const sit = getSituation(attempt.situationId);
    if (sit.id !== "none" && attempt.doctor.situationRaised && !attempt.doctor.situationHandled) pts -= 2;
    crit.push({
      id: "style", label: `${LABELS.style} (${style.name})`, status: enough ? "assessed" : "insufficient_evidence", points: enough ? Math.max(0, Math.round(pts * 2) / 2) : null, maxPoints: 10,
      rationale: `${met.length} of ${checks.length} ${style.name} behaviours: ${checks.map((c) => `${c.met ? "✓" : "✗"} ${c.label}`).join("; ")}.${sit.id !== "none" && attempt.doctor.situationRaised ? (attempt.doctor.situationHandled ? ` Handled the ${sit.name.toLowerCase()} situation.` : ` Didn't handle the ${sit.name.toLowerCase()} situation: ${sit.mrShould}`) : ""}`,
      evidence: met.map((c) => c.turnId!).filter(Boolean),
      tryInstead: `${style.name}: ${style.plan.open.toLowerCase()} → ${style.plan.proof.toLowerCase()} → ask “${style.bestAsk.replace(/[“”]/g, "")}” → ${style.plan.close.toLowerCase()}.`,
    });
  }

  // Delivery (25)
  const d = deliveryMetrics(turns, attempt.channel, (attempt.language ?? "en-IN") === "en-IN");
  if (!d.usable) {
    crit.push({ id: "delivery", label: LABELS.delivery, status: "insufficient_evidence", points: null, maxPoints: 25, rationale: attempt.channel === "voice" ? "Not enough reliable timing to judge delivery." : "Typed rehearsal: delivery isn't scored.", evidence: [], tryInstead: "Practise by voice to get delivery feedback." });
  } else {
    const wpm = d.wordsPerMinute!;
    const pace = wpm >= 110 && wpm <= 165 ? 8 : wpm >= 95 && wpm <= 185 ? 5 : 2;
    const pauses = attempt.mode === "solo" ? (d.longPauses! === 0 ? 6 : d.longPauses! <= 2 ? 4 : 1) : 6;
    const fil = d.fillersPer100! < 1.5 ? 6 : d.fillersPer100! < 3 ? 4 : d.fillersPer100! < 5 ? 2 : 0;
    let slot: number;
    if (attempt.mode === "solo") {
      const s = d.talkSeconds!, { min, max } = brand.timeSlotSeconds;
      slot = s >= min && s <= max ? 5 : s >= min * 0.7 && s <= max * 1.3 ? 3 : 1;
    } else {
      const longest = Math.max(...reps.filter((r) => r.startMs != null && r.endMs != null).map((r) => (r.endMs! - r.startMs!) / 1000));
      const limit = style?.id === "autocrat" || attempt.situationId === "busy" ? 25 : 45;
      slot = longest <= limit ? 5 : longest <= limit * 1.5 ? 3 : 1;
    }
    // A short burst can't show sustained delivery: in solo mode, credit scales with the share of the target time spoken.
    const sustain = attempt.mode === "solo" ? Math.min(1, d.talkSeconds! / brand.timeSlotSeconds.min) : 1;
    // Words per minute only means something in English for now (Indian languages pack more into a word).
    const english = (attempt.language ?? "en-IN") === "en-IN";
    const pts = english ? Math.round(((pace + pauses + fil) * sustain + slot) * 2) / 2 : Math.round((((pauses + fil) * sustain + slot) * 25) / 17 * 2) / 2;
    const timed = reps.filter((r) => r.startMs != null).map((r) => r.id);
    crit.push({
      id: "delivery", label: LABELS.delivery, status: "assessed", points: pts, maxPoints: 25,
      rationale: `${english ? "" : "Pace isn't judged outside English yet; scored on pauses, fillers and time. "}About ${wpm} words/min${attempt.mode === "solo" ? `, ${d.talkSeconds}s talk time (target ${brand.timeSlotSeconds.min}–${brand.timeSlotSeconds.max}s)${sustain < 1 ? " — too short to show sustained delivery" : ""}, ${d.longPauses} long pause(s)` : ""}, ${d.fillersPer100} fillers per 100 words. Browser timings are approximate; some fillers aren't transcribed.`,
      evidence: timed.slice(0, 3),
      tryInstead: pace < 8 ? (wpm > 165 ? "Slow down: pause after each number so the doctor can take it in." : "Lift the pace slightly; keep sentences short.") : fil < 6 ? "Replace fillers with a short pause." : slot < 5 ? (attempt.mode === "solo" ? "Fit the whole detail inside the time slot." : "Keep each turn under about 30 seconds.") : "Keep this pace and rhythm.",
    });
  }

  const assessed = crit.filter((c) => c.status === "assessed");
  const assessedPoints = assessed.reduce((n, c) => n + (c.points ?? 0), 0);
  const assessedMax = assessed.reduce((n, c) => n + c.maxPoints, 0);
  const pct = assessedMax ? (100 * assessedPoints) / assessedMax : 0;
  const labelOf: Record<string, string> = { coverage: "coverage", structure: "structure", fidelity: "fidelity", style: "style adaptation", delivery: "delivery" };
  const coverageLabel = [
    `${Number.isInteger(assessedPoints) ? assessedPoints : assessedPoints.toFixed(1)}/${assessedMax} assessed points`,
    ...crit.filter((c) => c.status === "insufficient_evidence").map((c) => `${labelOf[c.id]} unassessed`),
    ...crit.filter((c) => c.status === "not_applicable").map((c) => `${labelOf[c.id]} not applicable`),
  ].join(" · ");
  const ratio = (c: (typeof crit)[number]) => (c.points ?? 0) / c.maxPoints;
  const best = [...assessed].sort((a, b) => ratio(b) - ratio(a))[0];
  const worst = [...assessed].sort((a, b) => ratio(a) - ratio(b))[0];
  return {
    evaluator: meta.evaluator,
    model: meta.model,
    criteria: crit,
    steps,
    outOfOrder: ooo,
    flags,
    styleChecks: checks,
    delivery: { talkSeconds: d.talkSeconds, wordsPerMinute: d.wordsPerMinute, longPauses: d.longPauses, fillersPer100: d.fillersPer100, words: d.words },
    compliancePassed,
    readyToSubmit: compliancePassed && pct >= READY_THRESHOLD && assessedMax >= 60,
    assessedPoints,
    assessedMax,
    coverageLabel,
    didWell: j.didWell || (best ? `${best.label}: ${best.rationale}` : "Completed the detail."),
    practiseNext: j.practiseNext || (worst ? `${worst.label} — ${worst.tryInstead}` : "Try a tougher doctor."),
    createdAt: new Date().toISOString(),
  };
}

export function offlineJudgement(attempt: DetailingAttempt, brand: DetailingBrand): Judgement {
  const turns = attempt.turns;
  const cov = offlineCoverage(brand, turns);
  const flags = [...prohibitedFlags(brand, turns), ...numberFlags(brand, turns)];
  const reps = repTurns(turns);
  const defs = attempt.styleId ? STYLE_CHECKS[attempt.styleId] ?? [] : [];
  const styleChecks = defs.map((d) => {
    const t = d.test({ turns, reps, cov, flags });
    return { id: d.id, label: d.label, met: !!t, turnId: t?.id ?? null };
  });
  return { steps: cov, styleChecks, extraFlags: [] };
}

// ---------------------------------------------------------------- Claude judgement

const JudgementShape = z.object({
  key_points: z.array(z.object({ id: z.string(), status: z.enum(["covered", "partial", "missed"]), turn_id: z.string().nullable(), note: z.string() })),
  style_checks: z.array(z.object({ id: z.string(), met: z.boolean(), turn_id: z.string().nullable() })),
  extra_flags: z.array(z.object({ label: z.string(), turn_id: z.string(), quote: z.string(), critical: z.boolean() })).default([]),
  did_well: z.string(),
  practise_next: z.string(),
});

const JUDGE_TOOL: ToolSpec = {
  name: "submit_detailing_judgement",
  description: "Judge which approved key points the MR delivered and which style behaviours he showed.",
  input_schema: {
    type: "object",
    properties: {
      key_points: { type: "array", items: { type: "object", properties: { id: { type: "string" }, status: { type: "string", enum: ["covered", "partial", "missed"] }, turn_id: { type: ["string", "null"], description: "Turn ID like T4 where it was said" }, note: { type: "string", description: "Short note, e.g. what was missing" } }, required: ["id", "status", "turn_id", "note"] } },
      style_checks: { type: "array", items: { type: "object", properties: { id: { type: "string" }, met: { type: "boolean" }, turn_id: { type: ["string", "null"] } }, required: ["id", "met", "turn_id"] } },
      extra_flags: { type: "array", description: "Claims not in the approved script or contradicting it, that the checklist missed.", items: { type: "object", properties: { label: { type: "string" }, turn_id: { type: "string" }, quote: { type: "string" }, critical: { type: "boolean" } }, required: ["label", "turn_id", "quote", "critical"] } },
      did_well: { type: "string", description: "One specific thing done well, citing a turn." },
      practise_next: { type: "string", description: "One specific behaviour to practise next, with words the MR could use." },
    },
    required: ["key_points", "style_checks", "extra_flags", "did_well", "practise_next"],
  },
};

export async function claudeJudgement(attempt: DetailingAttempt, brand: DetailingBrand): Promise<Judgement> {
  const style = attempt.styleId ? getStyle(attempt.styleId) : undefined;
  const defs = attempt.mode === "doctor" && style ? STYLE_CHECKS[style.id] : [];
  const transcript = attempt.turns.map((t) => `[${t.id}] ${t.speaker === "rep" ? "MR" : "DOCTOR"}${t.startMs != null ? ` ${fmtMs(t.startMs)}` : ""}: ${t.text}`).join("\n");
  const raw = await callTool<unknown>({
    model: MODELS.evaluator,
    system: `You evaluate a medical representative's practice detailing against the company's APPROVED detailing story. The MR is trained to follow the script closely.
- "covered" = the key point's meaning was delivered accurately (paraphrase is fine, in any language). "partial" = incomplete or vague. "missed" = not said.
- Cite the turn ID where each covered/partial point was said. Never invent turn IDs.
- Style behaviours: judge only what the MR actually did. Not met if absent.
- extra_flags: only claims that go beyond or contradict the approved script (e.g. unapproved safety, efficacy or comparative claims, off-label use). Do not flag approved script lines. Numbers are checked separately.
- Speech recognition may garble words; give credit where the intended meaning is clear.${(attempt.language ?? "en-IN") !== "en-IN" ? `\n- This practice was in ${LANGUAGES[attempt.language as Language].name}, often mixed with English. Judge whether each key point's MEANING was conveyed in any language; numbers must still match. Quote evidence in the transcript's own words.` : ""}`,
    messages: [
      {
        role: "user",
        content: `BRAND: ${brand.brand} (${brand.company}) — ${brand.indication}. Composition: ${brand.composition}.

APPROVED STEPS AND KEY POINTS:
${brand.steps.map((s, i) => `${i + 1}. ${s.label}\n   Script: ${s.script.join(" ")}\n${s.keyPoints.map((k) => `   - [${k.id}]${k.mandatory ? " (mandatory)" : ""} ${k.text}`).join("\n")}`).join("\n")}

${defs.length ? `DOCTOR STYLE: ${style!.name} — ${style!.tagline} MR should: ${style!.mrShould.join("; ")}. Avoid: ${style!.avoid.join("; ")}.
STYLE BEHAVIOURS TO CHECK:
${defs.map((d) => `- [${d.id}] ${d.label}`).join("\n")}` : "MODE: solo run-through (no style checks; return an empty style_checks list)."}

TRANSCRIPT:
${transcript}

Return every key point id exactly once${defs.length ? " and every style behaviour id exactly once" : ""}.`,
      },
    ],
    tool: JUDGE_TOOL,
    maxTokens: 3000,
    timeoutMs: 60000,
  });
  const p = JudgementShape.safeParse(raw);
  if (!p.success) throw new Error(`Evaluator output invalid: ${p.error.issues[0]?.path.join(".")} ${p.error.issues[0]?.message}`);
  const kps = new Map(p.data.key_points.map((k) => [k.id, k]));
  const known = new Set(brand.steps.flatMap((s) => s.keyPoints.map((k) => k.id)));
  for (const id of kps.keys()) if (!known.has(id)) kps.delete(id);
  const steps: StepResult[] = brand.steps.map((s) => ({
    stepId: s.id,
    label: s.label,
    status: "missed",
    firstTurnId: null,
    keyPoints: s.keyPoints.map((k) => {
      const r = kps.get(k.id);
      return { id: k.id, text: k.text, status: r?.status ?? "missed", turnId: r?.turn_id ?? null, note: r?.note ?? "" };
    }),
  }));
  return {
    steps,
    styleChecks: defs.map((d) => {
      const r = p.data.style_checks.find((c) => c.id === d.id);
      return { id: d.id, label: d.label, met: !!r?.met, turnId: r?.turn_id ?? null };
    }),
    extraFlags: p.data.extra_flags.map((f) => ({ kind: "prohibited" as const, label: f.label, turnId: f.turn_id, quote: f.quote, critical: f.critical })),
    didWell: p.data.did_well,
    practiseNext: p.data.practise_next,
  };
}

export async function evaluateDetailing(attempt: DetailingAttempt, brand: DetailingBrand, mode: "claude" | "offline"): Promise<DetailingEvaluation> {
  if (mode === "offline" && (attempt.language ?? "en-IN") !== "en-IN") throw new Error(`The rule-based scorer works in English only; ${LANGUAGES[attempt.language as Language]?.name ?? "this language"} practice needs Claude scoring. Try again in a moment.`);
  if (mode === "offline") return scoreDetailing(attempt, brand, offlineJudgement(attempt, brand), { evaluator: "offline" });
  let err: unknown;
  for (let i = 0; i < 2; i++) {
    try {
      return scoreDetailing(attempt, brand, await claudeJudgement(attempt, brand), { evaluator: "claude", model: MODELS.evaluator });
    } catch (e) {
      err = e;
    }
  }
  throw err instanceof Error ? err : new Error("Evaluation failed");
}

// ---------------------------------------------------------------- the doctor

interface DoctorCtx {
  brand: DetailingBrand;
  style: DoctorStyle;
  situation: Situation;
  turns: Turn[]; // includes the new MR turn
  state: DoctorState;
  doctorTurnId: string;
  language?: Language;
}

/** How the doctor should speak in a non-English practice. */
function languageBlock(lang: Language | undefined, brandName: string): string {
  if (!lang || lang === "en-IN") return "";
  const name = LANGUAGES[lang].name;
  return `
LANGUAGE: This practice is in ${name}. Speak the way doctors in India actually talk to MRs: mostly ${name}, keeping common English medical and product words in English (acne, spray, study, percent, prescription, ${brandName}). Write ${name} words in ${name} script and English words in Latin letters. Write numbers as digits (97%). The MR may mix ${name} and English; speech recognition may garble words.`;
}

/** Puts a fixed line (e.g. the doctor's opening) into the practice language. Falls back to the English line. */
export async function localizeLine(text: string, lang: Language, brandName: string): Promise<string> {
  if (lang === "en-IN") return text;
  try {
    const out = await callTool<{ text: string }>({
      model: MODELS.customer,
      system: `Translate this line, spoken by an Indian dermatologist to a pharma rep, into natural spoken ${LANGUAGES[lang].name} as doctors in India say it: mostly ${LANGUAGES[lang].name} in its own script, keeping common English words (doctor, MR, clinic, ${brandName}) in English. Keep it as short as the original.`,
      messages: [{ role: "user", content: text }],
      tool: { name: "translated_line", description: "The translated line.", input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
      maxTokens: 200,
      timeoutMs: 8000,
    });
    return out?.text?.trim() || text;
  } catch {
    return text;
  }
}

const NEED_CUES: Record<string, Record<string, string[]>> = {
  autocrat: { "key-point": ["rega ?bpo", ...NOVELTY, "truncal", "back acne"], "strong-fact": [...STUDY, "360", "(2|two) minutes"] },
  analyzer: { evidence: STUDY, safety: ["erythema", "burning", "bleach", "irritation", "\\b100\\b", "hundred percent"] },
  socializer: { "patient-focus": ["patient", "comfort", "easy", "difficult", "struggl"], comfort: COMFORT },
  persuader: { novelty: NOVELTY, opinion: ["what do you think", "your (opinion|view|experience|thoughts)", "which (patients|type of patients) would you", "how do you see"] },
};
const NEED_QUESTIONS: Record<string, Record<string, string>> = {
  autocrat: { "key-point": "No long story. What is different?", "strong-fact": "Okay. Give me one fact. Why should I believe it?" },
  analyzer: { evidence: "Hmm… which study supports this?", safety: "And irritation? BPO can be harsh on the back." },
  socializer: { "patient-focus": "My patients struggle with their back acne… how will this actually help them?", comfort: "Is it comfortable for regular use? Will they continue it?" },
  persuader: { novelty: "Oh, interesting! But what is new in this?", opinion: "Hmm. And which type of patients would you start this in?" },
};

/** Deterministic doctor driven by the style guide. */
export function offlineDoctor(ctx: DoctorCtx): { reply: string; state: DoctorState; ended: boolean } {
  const { style, situation } = ctx;
  const s: DoctorState = structuredClone(ctx.state);
  const reps = repTurns(ctx.turns);
  const rep = reps[reps.length - 1];
  const n = reps.length;
  const text = rep.text;
  const parts: string[] = [];

  if (s.agreement) return { reply: /(thank|bye|see you|have a)/i.test(text) ? "Okay, thank you." : "Yes, yes — as I said.", state: { ...s, ended: /(thank|bye)/i.test(text) }, ended: /(thank|bye)/i.test(text) };

  // Needs met by what the MR said
  for (const [need, cues] of Object.entries(NEED_CUES[style.id])) {
    if (s.needsMet.includes(need)) continue;
    if (need === "opinion" ? isQuestion(text) && hit(text, cues) : hit(text, cues)) s.needsMet.push(need);
  }
  // Situation
  if (s.situationRaised && !s.situationHandled) {
    const handled =
      situation.id === "busy" ? words(text) <= 50 :
      situation.id === "price" ? hit(text, ["value", "mrp", "price list", "share", "afford", "worth", "cost-effective"]) && !hit(text, ["(₹|rs\\.?|rupees?) ?\\d+"]) :
      situation.id === "competitor" ? hit(text, ["gel", "back", "reach", "differen", "add", "along with", "together", "trial", "try"]) && !hit(text, ["(bad|useless|worse|inferior)"]) : true;
    if (handled) s.situationHandled = true;
  }

  // Style reactions to how the MR is talking
  if (n === 1) {
    const greeted = hit(text, ["good (morning|afternoon|evening)", "hello", "namaste", "greetings", "\\bhi\\b"]);
    if (style.id === "socializer") parts.push(greeted ? "Good, good, thank you. Tell me." : "Oh… okay. Go ahead.");
    else if (style.id === "autocrat") parts.push(words(text) > 40 ? "Wait, wait. Come to the point." : "Yes. Quickly.");
    else if (style.id === "persuader") parts.push("Okay, let's hear it!");
    else parts.push("Hmm. Go on.");
  } else if (style.id === "autocrat" && words(text) > 60) {
    s.pushbacks.push({ turnId: ctx.doctorTurnId, reason: "too long for an Autocrat" });
    parts.push("No long story. Key point.");
  }

  // Raise the situation early in the call
  if (!s.situationRaised && situation.doctorLine && n >= (situation.id === "busy" ? 1 : 2)) {
    s.situationRaised = true;
    parts.push(situation.doctorLine);
  }

  // The close
  const isClose = hit(text, CLOSE);
  const needs = Object.keys(NEED_CUES[style.id]);
  if (isClose && n >= 2) {
    const ok = needs.every((k) => s.needsMet.includes(k)) && (!s.situationRaised || s.situationHandled);
    if (ok) {
      s.agreement = { kind: style.id === "analyzer" ? "consider" : style.id === "persuader" ? "samples" : "trial", turnId: ctx.doctorTurnId, words: style.agreeLine };
      return { reply: style.agreeLine, state: s, ended: false };
    }
    s.pushbacks.push({ turnId: ctx.doctorTurnId, reason: "asked before the doctor's needs were met" });
    const unmet = needs.find((k) => !s.needsMet.includes(k));
    parts.push(s.situationRaised && !s.situationHandled && situation.doctorLine ? `Hmm. ${situation.doctorLine}` : unmet ? NEED_QUESTIONS[style.id][unmet] : style.notYetLine);
    return { reply: parts.join(" "), state: s, ended: false };
  }

  // Ask the next question this style cares about (once each), otherwise a short acknowledgement.
  if (parts.length <= 1 && n >= 2) {
    const unmet = needs.find((k) => !s.needsMet.includes(k) && !s.questionsAsked.includes(k));
    if (unmet) {
      s.questionsAsked.push(unmet);
      parts.push(NEED_QUESTIONS[style.id][unmet]);
    } else if (!parts.length) {
      parts.push(style.id === "autocrat" ? "Okay." : style.id === "analyzer" ? "Hmm. Okay." : style.id === "socializer" ? "Okay, that's good to know." : "Interesting. Go on.");
    }
  }
  if (!parts.length) parts.push("Hmm.");
  return { reply: parts.join(" "), state: s, ended: false };
}

const DOCTOR_TOOL: ToolSpec = {
  name: "doctor_turn",
  description: "Speak the doctor's next line and report what changed.",
  input_schema: {
    type: "object",
    properties: {
      reply: { type: "string", description: "What the doctor says aloud: natural Indian English, 1–2 short sentences, no brackets or stage directions." },
      needs_met: { type: "array", items: { type: "string" }, description: "IDs of this doctor's needs the MR has now satisfied." },
      situation_raised: { type: "boolean" },
      situation_handled: { type: "boolean" },
      agreement: { type: ["string", "null"], enum: ["trial", "samples", "consider", null], description: "Set only if in THIS reply you agree to try / take samples / consider the product." },
      end_call: { type: "boolean" },
    },
    required: ["reply", "needs_met", "situation_raised", "situation_handled", "agreement", "end_call"],
  },
};

export async function claudeDoctor(ctx: DoctorCtx): Promise<{ reply: string; state: DoctorState; ended: boolean }> {
  const { brand, style, situation } = ctx;
  const needs = Object.keys(NEED_CUES[style.id]);
  const system = `You are ${style.doctor}, a dermatologist in India, in a short practice call with a pharma medical representative (MR) who is detailing ${brand.brand}. Stay in character; never coach the MR.

YOUR BEHAVIOURAL STYLE: ${style.name} (${style.assertive} assertive, ${style.focus}-oriented) — "${style.tagline}"
How you behave: ${style.spot.join("; ")}.
Things you typically say: ${style.phrases.map((p) => `"${p}"`).join(" ")}
What wins you over: ${style.satisfiedBy}
Your needs (report each id in needs_met once the MR satisfies it): ${needs.map((n) => `${n} — ${NEED_QUESTIONS[style.id][n]}`).join(" | ")}
${situation.doctorLine ? `TODAY'S SITUATION: ${situation.name}. Early in the call say something like: "${situation.doctorLine}" (set situation_raised). Set situation_handled once the MR responds well: ${situation.mrShould}` : ""}

What you know: you treat truncal and back acne and know BPO gels and washes. You do not know this product's details until the MR tells you. If the MR claims something odd (cures acne, no side effects, numbers that sound off), question it.
Agree to a next step ONLY when the MR asks for it AND your needs are met${situation.doctorLine ? " AND the situation is handled" : ""}. Then say something like "${style.agreeLine}" and set agreement to "${style.id === "analyzer" ? "consider" : style.id === "persuader" ? "samples" : "trial"}". If the MR asks too early, push back like "${style.notYetLine}".
${style.id === "autocrat" ? "If the MR talks for long, interrupt: \"No long story. Key point.\"" : ""}
Speak briefly: one or two short sentences, under 25 words, naturally, like a real Indian doctor between patients. No lists or stage directions.${languageBlock(ctx.language, brand.brand)}`;
  const messages = ctx.turns.map((t) => ({ role: (t.speaker === "rep" ? "user" : "assistant") as "user" | "assistant", content: t.speaker === "rep" ? `MR: ${t.text}` : t.text }));
  if (messages[0]?.role === "assistant") messages.unshift({ role: "user", content: "(The MR knocks and enters your clinic.)" });
  const merged: typeof messages = [];
  for (const m of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += "\n" + m.content;
    else merged.push({ ...m });
  }
  const out = await callTool<{ reply: string; needs_met: string[]; situation_raised: boolean; situation_handled: boolean; agreement: "trial" | "samples" | "consider" | null; end_call: boolean }>({
    model: MODELS.customer,
    system,
    messages: merged,
    tool: DOCTOR_TOOL,
    maxTokens: 300,
    timeoutMs: 12000,
  });
  if (!out?.reply?.trim()) throw new Error("Doctor reply missing");
  const s: DoctorState = structuredClone(ctx.state);
  for (const id of out.needs_met ?? []) if (needs.includes(id) && !s.needsMet.includes(id)) s.needsMet.push(id);
  if (out.situation_raised && situation.doctorLine) s.situationRaised = true;
  if (out.situation_handled && s.situationRaised) s.situationHandled = true;
  if (out.agreement && !s.agreement && ["trial", "samples", "consider"].includes(out.agreement)) s.agreement = { kind: out.agreement, turnId: ctx.doctorTurnId, words: out.reply };
  return { reply: out.reply.trim(), state: { ...s, ended: s.ended || !!out.end_call }, ended: !!out.end_call };
}

export async function doctorRespond(ctx: DoctorCtx, mode: "claude" | "offline"): Promise<{ reply: string; state: DoctorState; ended: boolean; engine: "claude" | "offline"; note?: string }> {
  if (mode === "offline") return { ...offlineDoctor(ctx), engine: "offline" };
  try {
    return { ...(await claudeDoctor(ctx)), engine: "claude" };
  } catch (e: any) {
    const lang = ctx.language && ctx.language !== "en-IN" ? ` in English (the scripted doctor can't speak ${LANGUAGES[ctx.language].name})` : "";
    return { ...offlineDoctor(ctx), engine: "offline", note: `Claude doctor unavailable (${e?.message ?? "error"}); scripted doctor answered this turn${lang}.` };
  }
}
