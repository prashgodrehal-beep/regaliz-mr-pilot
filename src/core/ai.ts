/**
 * Thin wrapper around the Claude API. Server-only.
 * - Keys come from the environment, never from the browser.
 * - Every call asks for a tool so we get structured JSON back. Some models refuse a
 *   forced tool_choice; for those we fall back to "auto" plus an instruction.
 * - When no key is configured, the app runs in Offline mode.
 */
import Anthropic from "@anthropic-ai/sdk";

export type AIMode = "claude" | "offline";

export const MODELS = {
  customer: process.env.CLAUDE_CUSTOMER_MODEL || "claude-haiku-5-5",
  evaluator: process.env.CLAUDE_EVALUATOR_MODEL || "claude-sonnet-5-5",
  generator: process.env.CLAUDE_GENERATOR_MODEL || "claude-sonnet-5-5",
};

interface ToolCaller {
  messages: { create: (args: any) => Promise<any> };
}

let testClient: ToolCaller | null = null;
/** Tests inject a fake client here. */
export function __setClientForTests(c: ToolCaller | null) {
  testClient = c;
}

export function aiMode(): AIMode {
  if (testClient) return "claude";
  if (process.env.VP_FORCE_OFFLINE === "true") return "offline";
  return process.env.ANTHROPIC_API_KEY ? "claude" : "offline";
}

function client(): ToolCaller {
  if (testClient) return testClient;
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1 }) as unknown as ToolCaller;
}

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export class AIError extends Error {
  constructor(message: string, public readonly kind: "auth" | "rate_limit" | "timeout" | "bad_output" | "provider") {
    super(message);
  }
}

/** Models that rejected a forced tool_choice; we remember so we only pay the extra call once. */
const noForcedTool = new Set<string>();
export function __resetToolChoiceCache() {
  noForcedTool.clear();
}

function isToolChoiceRejection(e: any): boolean {
  const msg = String(e?.message ?? "") + JSON.stringify(e?.error ?? "");
  return e?.status === 400 && /tool_choice/i.test(msg);
}

/** Last resort: the model answered in text. Pull the first JSON object out of it. */
function jsonFromText(res: any): unknown | undefined {
  const text = (res?.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

export async function callTool<T = unknown>(opts: {
  model: string;
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  tool: ToolSpec;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<T> {
  const c = client();
  const timeoutMs = opts.timeoutMs ?? 20000;
  const deadline = Date.now() + timeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const send = (forced: boolean, messages = opts.messages) =>
    Promise.race([
      c.messages.create({
        model: opts.model,
        max_tokens: opts.maxTokens ?? 1024,
        system: forced
          ? opts.system
          : `${opts.system}\n\nIMPORTANT: Reply only by calling the \`${opts.tool.name}\` tool exactly once. Do not write any other text.`,
        messages,
        tools: [opts.tool],
        tool_choice: forced ? { type: "tool", name: opts.tool.name } : { type: "auto" },
      }),
      new Promise((_, reject) => {
        const left = Math.max(1000, deadline - Date.now());
        timer = setTimeout(() => reject(new AIError(`Claude did not respond within ${timeoutMs / 1000}s`, "timeout")), left);
      }),
    ]).finally(() => timer && clearTimeout(timer));

  const pick = (res: any) => res?.content?.find((b: any) => b.type === "tool_use" && b.name === opts.tool.name)?.input;

  try {
    let res: any;
    if (!noForcedTool.has(opts.model)) {
      try {
        res = await send(true);
      } catch (e) {
        if (!isToolChoiceRejection(e)) throw e;
        noForcedTool.add(opts.model); // this model doesn't allow forcing a tool; use "auto" from now on
      }
    }
    if (res === undefined) res = await send(false);
    let out = pick(res) ?? jsonFromText(res);
    if (out === undefined && noForcedTool.has(opts.model)) {
      // One nudge, then give up.
      res = await send(false, [
        ...opts.messages,
        { role: "user", content: `Please respond by calling the ${opts.tool.name} tool now.` },
      ]);
      out = pick(res) ?? jsonFromText(res);
    }
    if (out === undefined) throw new AIError("Claude returned no structured output", "bad_output");
    return out as T;
  } catch (e: any) {
    if (e instanceof AIError) throw e;
    const status = e?.status as number | undefined;
    if (status === 401 || status === 403) throw new AIError("Claude API key was rejected. Check ANTHROPIC_API_KEY.", "auth");
    if (status === 429) throw new AIError("Claude rate limit reached. Try again in a minute.", "rate_limit");
    throw new AIError(`Claude request failed: ${e?.message ?? "unknown error"}`, "provider");
  }
}
