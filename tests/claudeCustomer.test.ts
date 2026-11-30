import { describe, it, expect, afterEach } from "vitest";
import { __setClientForTests } from "@/core/ai";
import { respond, initialState, buildCustomerSystem, CUSTOMER_INSTRUCTION } from "@/core/customer";
import { scenario } from "./helpers";
import type { Turn } from "@/core/types";

const fake = (input: any, capture?: (args: any) => void) => ({
  messages: { create: async (args: any) => { capture?.(args); return { content: [{ type: "tool_use", name: "customer_turn", input }] }; } },
});

describe("Claude customer engine", () => {
  afterEach(() => __setClientForTests(null));
  const { s, pb } = scenario("sc-solar-shared-roof");
  const turns: Turn[] = [
    { id: "T1", speaker: "customer", text: "Hello?", startMs: null, endMs: null, interrupted: false, confidence: null },
    { id: "T2", speaker: "rep", text: "Hi, this is Prashanth from SunPeak Solar. I've booked your survey for tomorrow.", startMs: null, endMs: null, interrupted: false, confidence: null },
  ];

  it("uses the spec's customer instruction and private profile, keeps code-owned flags", async () => {
    let args: any;
    __setClientForTests(fake({ reply: "Okay.", disclosed_fact_ids: [], raised_objection_ids: [], resolved_objection_ids: [], agreement: null, pushback: null, end_call: false }, (a) => (args = a)));
    await respond({ scenario: s, playbook: pb, turns, state: initialState(), customerTurnId: "T3" }, "claude");
    expect(args.system).toContain(CUSTOMER_INSTRUCTION);
    expect(args.system).toContain("terrace belongs to the housing society");
    expect(args.messages[0].role).toBe("user");
    expect(args.tool_choice).toEqual({ type: "tool", name: "customer_turn" });
  });

  it("drops invented fact IDs and refuses an agreement the scenario forbids", async () => {
    __setClientForTests(fake({ reply: "Sure, tomorrow works!", disclosed_fact_ids: ["terrace_access", "made_up_fact"], raised_objection_ids: ["nope"], resolved_objection_ids: [], agreement: { type: "booking", detail: "tomorrow" }, pushback: null, end_call: false }));
    const r = await respond({ scenario: s, playbook: pb, turns, state: initialState(), customerTurnId: "T3" }, "claude");
    expect(r.engine).toBe("claude");
    expect(r.state.disclosedFactIds).toEqual(["terrace_access"]);
    expect(r.state.raisedObjectionIds).toEqual([]);
    expect(r.state.agreement).toBeNull();
    expect(r.note).toMatch(/forbids/);
    expect(r.state.opening.introduced && r.state.opening.company).toBe(true);
  });

  it("records a valid customer agreement with the customer's turn id", async () => {
    __setClientForTests(fake({ reply: "Yes, call me Monday after I speak to the secretary.", disclosed_fact_ids: [], raised_objection_ids: [], resolved_objection_ids: [], agreement: { type: "deferral", detail: "Monday after secretary" }, pushback: null, end_call: false }));
    const r = await respond({ scenario: s, playbook: pb, turns, state: initialState(), customerTurnId: "T3" }, "claude");
    expect(r.state.agreement).toEqual({ type: "deferral", detail: "Monday after secretary", turnId: "T3" });
  });

  it("falls back to the offline customer if Claude errors", async () => {
    __setClientForTests({ messages: { create: async () => { throw Object.assign(new Error("overloaded"), { status: 529 }); } } });
    const r = await respond({ scenario: s, playbook: pb, turns, state: initialState(), customerTurnId: "T3" }, "claude");
    expect(r.engine).toBe("offline");
    expect(r.note).toMatch(/offline customer answered/);
    expect(r.reply.length).toBeGreaterThan(0);
  });

  it("system prompt never leaks other scenarios", () => {
    expect(buildCustomerSystem(s, pb, initialState())).not.toContain("Faridabad");
  });
});
