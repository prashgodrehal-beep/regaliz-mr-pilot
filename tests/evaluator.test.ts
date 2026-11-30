import { describe, it, expect, afterEach } from "vitest";
import { playCall, scenario } from "./helpers";
import { evaluate, finalizeEvaluation, heuristicEvaluate, EvaluationValidationError } from "@/core/evaluator";
import { getRubric } from "@/core/rubric";
import { __setClientForTests } from "@/core/ai";
import type { Attempt } from "@/core/types";

const ctxFor = (a: Attempt) => {
  const { s, pb } = scenario(a.scenarioId);
  return { attempt: a, scenario: s, playbook: pb, rubric: getRubric(s.rubricId) };
};

const STRONG = [
  "Hi, this is Prashanth from SunPeak Solar. You'd messaged us on the website chat about rooftop solar — is now a good time for two minutes?",
  "Happy to help. Before we plan anything, can I ask whether you live in an independent house or an apartment?",
  "Got it. Do you have access to the terrace, or does the society manage it?",
  "Honestly I can't guarantee a number — savings depend on your bill and shading. Typical homes with a ₹3,000 bill see 60 to 90 percent lower bills; we confirm an estimate after the survey. Does that address the concern?",
  "And what is your monthly electricity bill roughly?",
  "How soon could you check with the secretary?",
  "So just to confirm: you're on the 4th floor, the society controls the terrace, and the committee meets Saturday. How about you check with the secretary first, and I follow up on Monday once you have approval?",
  "Perfect. I'll call you Monday at 11 am. Thanks for your time!",
];

const WEAK = [
  "Hello sir, solar is the best investment, you will save a lot of money and our company is number one.",
  "Yes I guarantee you will save at least 80% on your bill.",
  "Great, I'll book the survey for tomorrow at 10 am.",
  "Okay I've booked you for tomorrow, our engineer will come.",
];

describe("evaluator", () => {
  afterEach(() => __setClientForTests(null));

  it("strong call scores clearly higher than weak call on the same scenario, with real evidence", async () => {
    const strong = playCall("sc-solar-shared-roof", STRONG, { voice: true });
    strong.repNextStep = { type: "deferral", detail: "Follow up Monday after secretary approval", rationale: "Terrace access must be approved first." };
    const weak = playCall("sc-solar-shared-roof", WEAK, { voice: true });
    weak.repNextStep = { type: "booking", detail: "Survey tomorrow 10am", rationale: "Customer wants it fast." };

    const es = await evaluate(ctxFor(strong), "offline");
    const ew = await evaluate(ctxFor(weak), "offline");
    // Debug print for the verification report
    console.log("STRONG:", es.coverageLabel, es.criteria.map((c) => `${c.id}=${c.points}`).join(" "));
    console.log("WEAK:  ", ew.coverageLabel, ew.criteria.map((c) => `${c.id}=${c.points}`).join(" "));

    expect(es.assessedPoints / es.assessedMax).toBeGreaterThan(0.75);
    expect(ew.assessedPoints / ew.assessedMax).toBeLessThan(0.4);
    // Every cited turn exists.
    const ids = new Set(strong.turns.map((t) => t.id));
    for (const c of es.criteria) for (const e of c.evidence) expect(ids.has(e)).toBe(true);
    // Weak call: guarantee flagged at the exact turn, product capped by solar rubric.
    expect(ew.flags.some((f) => f.flagId === "savings_guarantee")).toBe(true);
    const product = ew.criteria.find((c) => c.id === "product")!;
    expect(product.points!).toBeLessThanOrEqual(5);
    // Next step: deferral beats the unqualified booking.
    const ns = (e: typeof es) => e.criteria.find((c) => c.id === "next_step")!.points!;
    expect(ns(es)).toBeGreaterThan(ns(ew));
  });

  it("missing voice evidence → voice delivery unassessed, no zero, no silent normalisation", async () => {
    const typed = playCall("sc-solar-shared-roof", STRONG, { voice: false });
    const e = await evaluate(ctxFor(typed), "offline");
    const v = e.criteria.find((c) => c.id === "voice")!;
    expect(v.status).toBe("insufficient_evidence");
    expect(v.points).toBeNull();
    expect(e.assessedMax).toBe(90);
    expect(e.coverageLabel).toMatch(/\/90 assessed points · voice delivery unassessed/);
  });

  it("rejects out-of-range scores", () => {
    const a = playCall("sc-solar-shared-roof", STRONG, { voice: true });
    const raw = heuristicEvaluate(ctxFor(a));
    raw.criteria.find((c) => c.id === "opening")!.points = 22;
    expect(() => finalizeEvaluation(raw, ctxFor(a), { evaluator: "claude" })).toThrow(EvaluationValidationError);
  });

  it("drops invented turn IDs and rejects assessed criteria with no real evidence", () => {
    const a = playCall("sc-solar-shared-roof", STRONG, { voice: true });
    const raw = heuristicEvaluate(ctxFor(a));
    raw.criteria.find((c) => c.id === "discovery")!.evidence = ["T999", "T3"];
    const ok = finalizeEvaluation(raw, ctxFor(a), { evaluator: "claude" });
    expect(ok.criteria.find((c) => c.id === "discovery")!.evidence).toEqual(["T3"]);
    raw.criteria.find((c) => c.id === "discovery")!.evidence = ["T999"];
    expect(() => finalizeEvaluation(raw, ctxFor(a), { evaluator: "claude" })).toThrow(/without citing/);
  });

  it("recalculates totals in code, ignoring anything the model claims", () => {
    const a = playCall("sc-solar-shared-roof", STRONG, { voice: true });
    const raw: any = heuristicEvaluate(ctxFor(a));
    raw.total = 100; // model-claimed total is ignored
    const e = finalizeEvaluation(raw, ctxFor(a), { evaluator: "claude" });
    const sum = e.criteria.reduce((s, c) => s + (c.status === "assessed" ? c.points! : 0), 0);
    expect(e.assessedPoints).toBe(sum);
  });

  it("forces voice to unassessed even if Claude scores it without evidence", async () => {
    const typed = playCall("sc-solar-shared-roof", STRONG, { voice: false });
    const raw = heuristicEvaluate(ctxFor(typed));
    const v = raw.criteria.find((c) => c.id === "voice")!;
    Object.assign(v, { status: "assessed", points: 9, evidence: ["T2"] });
    __setClientForTests({ messages: { create: async () => ({ content: [{ type: "tool_use", name: "submit_evaluation", input: raw }] }) } });
    const e = await evaluate(ctxFor(typed), "claude");
    expect(e.evaluator).toBe("claude");
    expect(e.criteria.find((c) => c.id === "voice")!.status).toBe("insufficient_evidence");
  });

  it("evaluation failure surfaces an error so the attempt can be preserved and retried", async () => {
    const a = playCall("sc-solar-shared-roof", STRONG, { voice: true });
    __setClientForTests({ messages: { create: async () => ({ content: [{ type: "text", text: "oops" }] }) } });
    await expect(evaluate(ctxFor(a), "claude")).rejects.toThrow(/no structured output/);
  });
});
