import { describe, it, expect, afterEach } from "vitest";
import { __setClientForTests, __resetToolChoiceCache, callTool } from "@/core/ai";

const tool = { name: "submit", description: "x", input_schema: { type: "object" } };
const rejection = Object.assign(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"tool_choice: type \\"tool\\" and \\"any\\" are not supported for this model."}}'), { status: 400 });

describe("callTool tool_choice fallback", () => {
  afterEach(() => { __setClientForTests(null); __resetToolChoiceCache(); });

  it("retries with auto when the model rejects a forced tool, and remembers it", async () => {
    const calls: any[] = [];
    __setClientForTests({ messages: { create: async (a: any) => {
      calls.push(a);
      if (a.tool_choice.type === "tool") throw rejection;
      return { content: [{ type: "tool_use", name: "submit", input: { score: 7 } }] };
    } } });
    const opts = { model: "m1", system: "s", messages: [{ role: "user" as const, content: "hi" }], tool };
    expect(await callTool(opts)).toEqual({ score: 7 });
    expect(calls.map((c) => c.tool_choice.type)).toEqual(["tool", "auto"]);
    await callTool(opts);
    expect(calls.map((c) => c.tool_choice.type)).toEqual(["tool", "auto", "auto"]);
  });

  it("accepts JSON written as text, and nudges once if there is nothing", async () => {
    let n = 0;
    __setClientForTests({ messages: { create: async (a: any) => {
      if (a.tool_choice.type === "tool") throw rejection;
      n++;
      return n === 1 ? { content: [{ type: "text", text: "Sure." }] } : { content: [{ type: "text", text: 'Here: {"ok": true}' }] };
    } } });
    expect(await callTool({ model: "m2", system: "s", messages: [{ role: "user", content: "hi" }], tool })).toEqual({ ok: true });
    expect(n).toBe(2);
  });

  it("does not swallow other 400 errors", async () => {
    __setClientForTests({ messages: { create: async () => { throw Object.assign(new Error("400 max_tokens too large"), { status: 400 }); } } });
    await expect(callTool({ model: "m3", system: "s", messages: [{ role: "user", content: "hi" }], tool })).rejects.toThrow(/max_tokens/);
  });
});
