import { describe, it, expect, afterEach } from "vitest";
import { REGABPO_SPRAY, getStyle, getSituation } from "@/core/detailing/seed";
import { initialDoctorState, offlineDoctor, evaluateDetailing, numberFlags, prohibitedFlags, doctorRespond } from "@/core/detailing/engine";
import type { DetailingAttempt, StyleId, SituationId } from "@/core/detailing/types";
import type { Turn } from "@/core/types";
import { __setClientForTests } from "@/core/ai";

const brand = REGABPO_SPRAY;

function attempt(mode: "solo" | "doctor", styleId: StyleId | null, situationId: SituationId = "none"): DetailingAttempt {
  return {
    id: "d-test", orgId: "demo-org", repName: "Test MR", brandId: brand.id, brandVersion: 1, mode, styleId, situationId,
    channel: "voice", engine: "offline", status: "in_progress", turns: [], transcriptKept: true, doctor: initialDoctorState(), language: "en-IN", doctorUndo: null,
    evaluation: null, evaluationError: null, engineNotes: [], startedAt: "", endedAt: null,
  };
}

/** Plays MR lines; in doctor mode the offline doctor replies. Timings simulate ~150 wpm voice. */
function play(a: DetailingAttempt, lines: string[], gapMs = 600) {
  let clock = 0;
  const style = a.styleId ? getStyle(a.styleId)! : null;
  if (a.mode === "doctor" && style) a.turns.push({ id: "T1", speaker: "customer", text: style.openingLine, startMs: 0, endMs: 2000, interrupted: false, confidence: null });
  clock = 2500;
  for (const line of lines) {
    const dur = Math.max(1500, line.split(/\s+/).length * 400);
    const rep: Turn = { id: `T${a.turns.length + 1}`, speaker: "rep", text: line, startMs: clock, endMs: clock + dur, interrupted: false, confidence: 0.9 };
    a.turns.push(rep);
    clock += dur + gapMs;
    if (a.mode === "doctor" && style) {
      const id = `T${a.turns.length + 1}`;
      const r = offlineDoctor({ brand, style, situation: getSituation(a.situationId), turns: a.turns, state: a.doctor, doctorTurnId: id });
      a.doctor = r.state;
      a.turns.push({ id, speaker: "customer", text: r.reply, startMs: clock, endMs: clock + 2500, interrupted: false, confidence: null });
      clock += 3000;
    }
  }
  return a;
}

const SOLO_STRONG = [
  "Good morning Doctor, I am Prashanth from Regaliz Medicare.",
  "Doctor, we know that truncal acne on the back and chest is difficult to manage, not because the medicine doesn't work, but because the patient simply cannot reach the site of the lesion. Applying a cream to one's own back is messy and often impossible.",
  "That's why I'm excited to present RegaBPO Spray, the best-suited option for truncal acne, because it lets the patient reach the unreachable with a convenient 360 degree spray nozzle.",
  "It's not just the delivery, it's the formula. 2% salicylic acid clears pores and prevents new lesions. 2.5% potassium azeloyl diglycinate regulates sebum with anti-inflammatory action. 2.5% benzoyl peroxide gives rapid bactericidal action without resistance. And D-panthenol repairs the skin barrier.",
  "Doctor, the results speak for themselves. In a PMS study on 33 truncal acne patients for 6 weeks during winter, 97% saw a reduction in papules and pustules, 94% saw a reduction in comedones, 97% reported no clogged pores, and 100% reported no erythema, burning or bleaching. Patients see visible results in just 3 weeks.",
  "It is quick drying and sets in only 2 minutes, so it won't stain the clothes.",
  "So Doctor, for your patients struggling with back acne who want a mess-free, effective solution, kindly prescribe RegaBPO Spray. It's the perfect companion to the RegaBPO Wash for a complete 24-hour regimen.",
];

const SOLO_WEAK = [
  "Doctor, RegaBPO Spray is the number one product for acne with no side effects.",
  "It has salicylic acid and BPO. In our study 95% of papules went away in 1 week.",
  "Please prescribe.",
];

describe("detailing: script adherence scoring", () => {
  afterEach(() => __setClientForTests(null));

  it("strong solo run-through: all steps covered, in order, ready to submit", async () => {
    const a = play(attempt("solo", null), SOLO_STRONG, 800);
    const e = await evaluateDetailing(a, brand, "offline");
    console.log("SOLO STRONG", e.coverageLabel, e.criteria.map((c) => `${c.id}=${c.points}`).join(" "));
    expect(e.steps.every((s) => s.status === "covered")).toBe(true);
    expect(e.outOfOrder).toEqual([]);
    expect(e.flags).toEqual([]);
    expect(e.compliancePassed).toBe(true);
    expect(e.criteria.find((c) => c.id === "style")!.status).toBe("not_applicable");
    expect(e.assessedPoints / e.assessedMax).toBeGreaterThan(0.85);
    expect(e.readyToSubmit).toBe(true);
  });

  it("weak run-through: misquoted numbers + prohibited claims block submission", async () => {
    const a = play(attempt("solo", null), SOLO_WEAK);
    const e = await evaluateDetailing(a, brand, "offline");
    console.log("SOLO WEAK", e.coverageLabel, e.flags.map((f) => `${f.kind}:${f.quote}`).join(" | "));
    expect(e.compliancePassed).toBe(false);
    expect(e.readyToSubmit).toBe(false);
    expect(e.flags.some((f) => f.kind === "misquote" && f.quote.includes("95"))).toBe(true);
    expect(e.flags.some((f) => f.kind === "misquote" && /1 week/.test(f.quote))).toBe(true);
    expect(e.flags.some((f) => f.label.startsWith("Absolute safety"))).toBe(true);
    expect(e.steps.find((s) => s.stepId === "proof")!.status).not.toBe("covered");
    expect(e.assessedPoints / e.assessedMax).toBeLessThan(0.4);
  });

  it("number check: words and digits, correct values pass, wrong ones flag", () => {
    const t = (text: string): Turn[] => [{ id: "T1", speaker: "rep", text, startMs: null, endMs: null, interrupted: false, confidence: null }];
    expect(numberFlags(brand, t("ninety-seven percent saw fewer papules and pustules, 94% fewer comedones"))).toEqual([]);
    expect(numberFlags(brand, t("dries in two minutes; results in 3 weeks; study of 6 weeks on 33 patients"))).toEqual([]);
    expect(numberFlags(brand, t("90% of patients saw fewer comedones")).length).toBe(1);
    expect(numberFlags(brand, t("it dries in 5 minutes")).length).toBe(1);
  });

  it("prohibited claims respect negation", () => {
    const t = (text: string): Turn[] => [{ id: "T1", speaker: "rep", text, startMs: null, endMs: null, interrupted: false, confidence: null }];
    expect(prohibitedFlags(brand, t("I can't say there are no side effects, but 100% reported no erythema"))).toEqual([]);
    expect(prohibitedFlags(brand, t("It cures acne permanently")).length).toBeGreaterThan(0);
    expect(prohibitedFlags(brand, t("It costs Rs 450")).at(0)?.kind).toBe("unverified");
  });

  it("detailing out of order is detected", async () => {
    const lines = [SOLO_STRONG[0], SOLO_STRONG[6], SOLO_STRONG[2], SOLO_STRONG[1], SOLO_STRONG[3], SOLO_STRONG[4], SOLO_STRONG[5]];
    const e = await evaluateDetailing(play(attempt("solo", null), lines), brand, "offline");
    expect(e.outOfOrder.length).toBeGreaterThan(0);
  });
});

describe("detailing: doctor styles", () => {
  it("Autocrat: a long story gets interrupted; brief + one fact + direct close wins a trial", async () => {
    const long = play(attempt("doctor", "autocrat"), ["Good morning doctor", SOLO_STRONG[1] + " " + SOLO_STRONG[3]]);
    expect(long.turns.at(-1)!.text).toMatch(/No long story|Key point/);

    const a = play(attempt("doctor", "autocrat"), [
      "Good morning Doctor, Prashanth from Regaliz. One key point.",
      "RegaBPO Spray: a 360 degree nozzle so patients can treat back acne they cannot reach.",
      "One fact: in a PMS study of 33 patients, 97% saw fewer papules and pustules in 6 weeks.",
      "Can I expect RegaBPO Spray in your next back-acne patient?",
    ]);
    console.log(a.turns.map((t) => `${t.id} ${t.speaker}: ${t.text}`).join("\n"));
    expect(a.doctor.agreement?.kind).toBe("trial");
    const e = await evaluateDetailing(a, brand, "offline");
    const s = e.criteria.find((c) => c.id === "style")!;
    expect(s.points).toBeGreaterThanOrEqual(7.5);
  });

  it("Analyzer: asking for the prescription before evidence gets pushback", () => {
    const a = play(attempt("doctor", "analyzer"), ["Good morning Doctor.", "This is RegaBPO Spray for back acne. Kindly prescribe it."]);
    expect(a.doctor.agreement).toBeNull();
    expect(a.turns.at(-1)!.text).toMatch(/evidence|study|irritation/i);
  });

  it("Analyzer: evidence + safety + no pressure → agrees to consider", () => {
    const a = play(attempt("doctor", "analyzer"), [
      "Good morning Doctor, here is the evidence on RegaBPO Spray for truncal acne.",
      "In a PMS study on 33 truncal acne patients over 6 weeks, 97% saw fewer papules and pustules and 94% fewer comedones.",
      "On tolerability, 100% of patients reported no erythema, burning or bleaching.",
      "Would you consider it for a suitable back-acne patient? Please take your time.",
    ]);
    expect(a.doctor.agreement?.kind).toBe("consider");
  });

  it("Socializer: needs patient focus and comfort; Persuader: needs novelty and his opinion", () => {
    const so = play(attempt("doctor", "socializer"), [
      "Good morning Doctor, how have you been?",
      "What difficulty do your patients face treating acne on their back?",
      "RegaBPO Spray reaches the back with a 360 nozzle, it is mess-free and dries in 2 minutes so it won't stain clothes.",
      "Would you kindly try it in a suitable patient?",
    ]);
    expect(so.doctor.agreement?.kind).toBe("trial");
    const pe = play(attempt("doctor", "persuader"), [
      "Good morning Doctor! One new angle today.",
      "RegaBPO Spray is a new 360 degree spray format that reaches the unreachable back.",
      "What do you think, which patients would you start this in?",
      "Shall I leave a few samples for you to try and review?",
    ]);
    expect(pe.doctor.agreement?.kind).toBe("samples");
  });

  it("Situation: competitor-loyal doctor must be handled before the close", () => {
    const a = play(attempt("doctor", "autocrat", "competitor"), [
      "Good morning Doctor, one key point: RegaBPO Spray with a 360 nozzle for back acne.",
      "One fact: 97% of 33 patients saw fewer papules and pustules.",
      "Can I expect it in your next patient?",
    ]);
    expect(a.doctor.situationRaised).toBe(true);
    expect(a.doctor.agreement).toBeNull();
    play(a, ["Respect your gel, Doctor. A gel is hard to reach on the back; the spray adds salicylic acid and PAD. Please try it in your next back-acne patient."]);
    expect(a.doctor.situationHandled).toBe(true);
    expect(a.doctor.agreement?.kind).toBe("trial");
  });

  it("Claude doctor output is validated; failures fall back to the scripted doctor", async () => {
    const style = getStyle("analyzer")!;
    const a = attempt("doctor", "analyzer");
    a.turns.push({ id: "T1", speaker: "customer", text: style.openingLine, startMs: null, endMs: null, interrupted: false, confidence: null });
    a.turns.push({ id: "T2", speaker: "rep", text: "Good morning doctor, kindly prescribe RegaBPO Spray.", startMs: null, endMs: null, interrupted: false, confidence: null });
    __setClientForTests({ messages: { create: async () => ({ content: [{ type: "tool_use", name: "doctor_turn", input: { reply: "Hmm, what is the evidence?", needs_met: ["evidence", "invented-need"], situation_raised: false, situation_handled: false, agreement: null, end_call: false } }] }) } });
    const r = await doctorRespond({ brand, style, situation: getSituation("none"), turns: a.turns, state: a.doctor, doctorTurnId: "T3" }, "claude");
    expect(r.engine).toBe("claude");
    expect(r.state.needsMet).toEqual(["evidence"]);
    __setClientForTests({ messages: { create: async () => { throw new Error("overloaded"); } } });
    const f = await doctorRespond({ brand, style, situation: getSituation("none"), turns: a.turns, state: a.doctor, doctorTurnId: "T3" }, "claude");
    expect(f.engine).toBe("offline");
    expect(f.note).toMatch(/scripted doctor/);
  });

  it("Claude judgement: invented turn ids and unknown key points are ignored; points computed in code", async () => {
    const a = play(attempt("solo", null), SOLO_STRONG, 800);
    __setClientForTests({ messages: { create: async () => ({ content: [{ type: "tool_use", name: "submit_detailing_judgement", input: {
      key_points: [{ id: "truncal-hard", status: "covered", turn_id: "T2", note: "" }, { id: "study", status: "covered", turn_id: "T99", note: "" }, { id: "made-up", status: "covered", turn_id: "T2", note: "" }],
      style_checks: [], extra_flags: [{ label: "Invented claim", turn_id: "T42", quote: "x", critical: true }], did_well: "Clear need.", practise_next: "Add the proof." } }] }) } });
    const e = await evaluateDetailing(a, brand, "claude");
    expect(e.evaluator).toBe("claude");
    const study = e.steps.flatMap((s) => s.keyPoints).find((k) => k.id === "study")!;
    expect(study.status).toBe("missed"); // T99 doesn't exist
    expect(e.flags.some((f) => f.label === "Invented claim")).toBe(false); // T42 doesn't exist
    expect(e.criteria.find((c) => c.id === "coverage")!.points).toBeLessThan(10);
  });
});
