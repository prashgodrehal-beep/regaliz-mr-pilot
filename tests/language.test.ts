import { describe, it, expect, afterEach } from "vitest";
import { __setClientForTests } from "@/core/ai";
import { claudeDoctor, localizeLine, initialDoctorState, evaluateDetailing, scoreDetailing, offlineJudgement } from "@/core/detailing/engine";
import { REGABPO_SPRAY, getStyle, getSituation } from "@/core/detailing/seed";
import { splitForSpeech } from "@/core/speech";
import { signSpeech, verifySpeech, speechUrls } from "@/server/speechSign";
import { applyPrevDoctor } from "@/server/detailing";
import type { DetailingAttempt } from "@/core/detailing/types";
import type { Turn } from "@/core/types";

const fakeTool = (name: string, input: any, capture?: (a: any) => void) => ({
  messages: { create: async (args: any) => { capture?.(args); return { content: [{ type: "tool_use", name, input }] }; } },
});
const T = (id: string, speaker: "rep" | "customer", text: string, startMs: number | null = null, endMs: number | null = null): Turn => ({ id, speaker, text, startMs, endMs, interrupted: false, confidence: speaker === "rep" ? 0.9 : null });

describe("practice languages", () => {
  afterEach(() => __setClientForTests(null));

  it("tells the Claude doctor to speak the chosen language, mixed with English medical words", async () => {
    let args: any;
    __setClientForTests(fakeTool("doctor_turn", { reply: "ಸರಿ, ಸ್ಟಡಿ ತೋರಿಸಿ.", needs_met: [], situation_raised: false, situation_handled: false, agreement: null, end_call: false }, (a) => (args = a)));
    const out = await claudeDoctor({ brand: REGABPO_SPRAY, style: getStyle("analyzer")!, situation: getSituation("none"), turns: [T("T1", "customer", "Yes?"), T("T2", "rep", "Namaskara doctor")], state: initialDoctorState(), doctorTurnId: "T3", language: "kn-IN" });
    expect(out.reply).toBe("ಸರಿ, ಸ್ಟಡಿ ತೋರಿಸಿ.");
    expect(args.system).toContain("This practice is in Kannada");
    expect(args.system).toContain("Kannada script");
    // English practice gets no language block
    await claudeDoctor({ brand: REGABPO_SPRAY, style: getStyle("analyzer")!, situation: getSituation("none"), turns: [T("T1", "customer", "Yes?"), T("T2", "rep", "Hello doctor")], state: initialDoctorState(), doctorTurnId: "T3" });
    expect(args.system).not.toContain("LANGUAGE:");
  });

  it("translates the opening line, and falls back to English if Claude fails", async () => {
    __setClientForTests(fakeTool("translated_line", { text: "हाँ, बताइए। दो मिनट हैं।" }));
    expect(await localizeLine("Yes, tell me. I have two minutes.", "hi-IN", "RegaBPO Spray")).toBe("हाँ, बताइए। दो मिनट हैं।");
    __setClientForTests({ messages: { create: async () => { throw Object.assign(new Error("down"), { status: 500 }); } } });
    expect(await localizeLine("Yes, tell me.", "hi-IN", "RegaBPO Spray")).toBe("Yes, tell me.");
    expect(await localizeLine("Yes, tell me.", "en-IN", "RegaBPO Spray")).toBe("Yes, tell me.");
  });

  it("splits Hindi (danda) and Kannada sentences for faster voicing", () => {
    expect(splitForSpeech("ठीक है, मेरे पास दो मिनट हैं। बताइए इस स्प्रे में नया क्या है?")).toEqual(["ठीक है, मेरे पास दो मिनट हैं।", "बताइए इस स्प्रे में नया क्या है?"]);
    expect(splitForSpeech("ಸರಿ, ನನಗೆ ಎರಡು ನಿಮಿಷ ಇದೆ. ಈ ಸ್ಪ್ರೇ ಬಗ್ಗೆ ಹೇಳಿ.")).toHaveLength(2);
  });

  it("signs the language too: a Kannada line can't be replayed as Hindi", () => {
    const sig = signSpeech("analyzer", "ಸರಿ", "kn-IN");
    expect(verifySpeech("analyzer", "ಸರಿ", sig, "kn-IN")).toBe(true);
    expect(verifySpeech("analyzer", "ಸರಿ", sig, "hi-IN")).toBe(false);
    expect(speechUrls("analyzer", "ಸರಿ ಡಾಕ್ಟರ್", "kn-IN")[0]).toContain("lang=kn-IN");
  });

  it("scores delivery without words-per-minute outside English, and refuses the English-only scorer", async () => {
    const a = {
      id: "d-kn", orgId: "demo-org", repName: "Ravi", brandId: REGABPO_SPRAY.id, brandVersion: 1, mode: "solo", styleId: null, situationId: "none",
      channel: "voice", engine: "offline", status: "ended", transcriptKept: true, doctor: initialDoctorState(), language: "kn-IN", doctorUndo: null,
      evaluation: null, evaluationError: null, engineNotes: [], startedAt: "", endedAt: null,
      turns: [T("T1", "rep", "ನಮಸ್ಕಾರ ಡಾಕ್ಟರ್ RegaBPO Spray ಬಗ್ಗೆ ಹೇಳುತ್ತೇನೆ ಬೆನ್ನಿನ ಮೊಡವೆಗಳಿಗೆ ಇದು ಸುಲಭ 360 ಡಿಗ್ರಿ ನಾಜಲ್ ಇದೆ ಮತ್ತು 33 ರೋಗಿಗಳ ಅಧ್ಯಯನ", 0, 40000), T("T2", "rep", "ದಯವಿಟ್ಟು ನಿಮ್ಮ ಮುಂದಿನ ರೋಗಿಗೆ ಪ್ರಿಸ್ಕ್ರೈಬ್ ಮಾಡಿ", 41000, 60000)],
    } as unknown as DetailingAttempt;
    await expect(evaluateDetailing(a, REGABPO_SPRAY, "offline")).rejects.toThrow(/English only/);
    const ev = scoreDetailing(a, REGABPO_SPRAY, offlineJudgement(a, REGABPO_SPRAY), { evaluator: "offline" });
    const d = ev.criteria.find((c) => c.id === "delivery")!;
    expect(d.rationale).toMatch(/Pace isn't judged outside English/);
    expect(d.points).not.toBeNull();
    expect(d.points!).toBeLessThanOrEqual(25);
  });
});

describe("doctor reply the MR talked over", () => {
  const before = { ...initialDoctorState(), needsMet: ["data"] };
  const after = { ...before, needsMet: ["data", "safety"], agreement: { kind: "consider" as const, turnId: "T4", words: "I'll consider it." } };
  const base = { turns: [T("T1", "customer", "Yes?"), T("T2", "rep", "Here is the study"), T("T3", "rep", "and one more thing"), T("T4", "customer", "I'll consider it.")], doctor: after, doctorUndo: { turnId: "T4", state: before } };

  it("removes an unplayed reply and restores the doctor's earlier state", () => {
    const r = applyPrevDoctor(base, { turnId: "T4", startMs: null, endMs: null, interrupted: true, unsaid: true });
    expect(r.undone).toBe(true);
    expect(r.turns.map((t) => t.id)).toEqual(["T1", "T2", "T3"]);
    expect(r.doctor.agreement).toBeNull();
    expect(r.doctor.needsMet).toEqual(["data"]);
  });
  it("ignores a stale or mismatched request, and records timings for a played reply", () => {
    expect(applyPrevDoctor(base, { turnId: "T1", startMs: null, endMs: null, interrupted: true, unsaid: true }).undone).toBe(false);
    const played = applyPrevDoctor(base, { turnId: "T4", startMs: 5000, endMs: 7000, interrupted: false });
    expect(played.turns[3].startMs).toBe(5000);
    expect(played.doctor).toBe(after);
  });
});
