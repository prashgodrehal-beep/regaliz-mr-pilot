/**
 * The simulated customer.
 *
 * Two engines share one state ledger:
 *  - Claude: improvises natural replies inside the private profile, returns structured updates.
 *  - Offline: deterministic, rule-based customer driven entirely by scenario data.
 *
 * Code (not the model) owns: opening detection, prohibited-claim flags, ID validation.
 * The customer — never the rep — establishes agreement to a next step.
 */
import type { CustomerState, Playbook, Scenario, Turn, OutcomeType } from "./types";
import { anyMatch, detectFlags, detectRepMoves, norm, questionClauses, splitClauses } from "./text";
import { MODELS, callTool, type ToolSpec } from "./ai";

export function initialState(): CustomerState {
  return {
    disclosedFactIds: [],
    raisedObjectionIds: [],
    resolvedObjectionIds: [],
    agreement: null,
    pushbacks: [],
    flagsHit: [],
    opening: { introduced: false, company: false, inquiry: false, permission: false },
    factTurns: {},
    repQuestions: 0,
    customerQuestionIdx: 0,
    patience: 3,
    ended: false,
  };
}

export interface TurnContext {
  scenario: Scenario;
  playbook: Playbook;
  turns: Turn[]; // includes the new rep turn as the last item
  state: CustomerState;
  customerTurnId: string;
}

export interface CustomerReply {
  reply: string;
  state: CustomerState;
  ended: boolean;
  engine: "claude" | "offline";
  note?: string;
}

/** Updates that code owns regardless of engine. Returns flags newly hit this turn. */
export function applyDeterministic(ctx: TurnContext): { state: CustomerState; newFlags: CustomerState["flagsHit"] } {
  const s: CustomerState = structuredClone(ctx.state);
  const repTurn = ctx.turns[ctx.turns.length - 1];
  const moves = detectRepMoves(repTurn.text, ctx.playbook);
  const repCount = ctx.turns.filter((t) => t.speaker === "rep").length;
  // Opening behaviours only count in the first two rep turns.
  if (repCount <= 2) {
    s.opening.introduced ||= moves.introduced;
    s.opening.company ||= moves.company;
    s.opening.inquiry ||= moves.inquiry;
    s.opening.permission ||= moves.permission;
  }
  if (moves.question) s.repQuestions += 1;
  const newFlags = detectFlags(repTurn.text, ctx.playbook).map((f) => ({ ...f, turnId: repTurn.id }));
  s.flagsHit.push(...newFlags);
  return { state: s, newFlags };
}

/** A next step is only "proposed" when a clause contains a proposing verb, not when it is merely mentioned. */
const PROPOSAL_VERB =
  /(shall (we|i)|can (i|we) (book|schedule|fix|set|arrange|call|come|send|check|visit|block|get)|let me|let'?s|would you like|how about|what if (we|i)|why don'?t (we|you|i)|(i|we)('ll| will| can| could) (book|schedule|block|fix|arrange|call|send|check|come|look|find|shortlist|follow|get back|ring|speak|share|leave)|(i|we)('ve| have) (booked|scheduled|blocked|fixed)|\bbook (a|the|you|your|it)\b|schedule (a|the|your)|fix (a|the) (visit|time|slot)|come (and|to) see|thanks for your time|have a (good|great|nice)|call you (back|later|tomorrow|this evening|at|after)|get back to you|follow up (on|with|after|once))/;

export function findProposal(text: string, scenario: Scenario) {
  for (const clause of splitClauses(norm(text))) {
    if (!PROPOSAL_VERB.test(clause)) continue;
    for (const rule of scenario.outcomes) {
      if (anyMatch(clause, rule.proposalPatterns)) return rule;
    }
  }
  return null;
}

/** Facts unlock only from what the rep asked (question clauses) or proposed. */
function askedText(text: string): string {
  return questionClauses(text).join(" ");
}

// ---------------- Offline engine ----------------

export function offlineRespond(ctx: TurnContext): CustomerReply {
  const { scenario, playbook } = ctx;
  const c = scenario.customer;
  const { state: s, newFlags } = applyDeterministic(ctx);
  const repTurn = ctx.turns[ctx.turns.length - 1];
  const rep = repTurn.text;
  const moves = detectRepMoves(rep, playbook);
  const repCount = ctx.turns.filter((t) => t.speaker === "rep").length;
  const timed = !!c.timeLimitSeconds;
  const parts: string[] = [];
  let ended = false;

  if (s.agreement) {
    // Already agreed; keep it short and let the rep close.
    const closing = /(bye|thank|talk (then|soon)|see you|speak (then|soon)|have a)/.test(norm(rep));
    return {
      reply: closing ? "Thanks, bye." : "Yes, as we agreed. Thanks.",
      state: { ...s, ended: closing },
      ended: closing,
      engine: "offline",
    };
  }

  // 1. Opening reaction
  if (repCount === 1) {
    const good = moves.introduced && (moves.company || moves.inquiry);
    if (good) parts.push(c.lines.goodOpening);
    else {
      parts.push(c.lines.rushedOpening);
      if (timed) s.patience -= 1;
    }
    if (timed && moves.pitchy) s.patience -= 2;
    if (timed && moves.permission) s.patience += 1;
  } else if (timed) {
    if (moves.pitchy) s.patience -= 2;
    else if (!s.opening.permission && !moves.question) s.patience -= 1;
    if (moves.permission) s.patience += 1;
  }

  // 2. Fact disclosure — only when the rep asks a relevant question (paraphrases match via triggers).
  const proposal = findProposal(rep, scenario);
  const asked = askedText(rep) + (proposal ? " " + rep : "");
  if (asked.trim()) {
    let n = 0;
    for (const f of c.facts) {
      if (n >= 2) break;
      if (f.disclosure !== "on_ask" || s.disclosedFactIds.includes(f.id)) continue;
      if (f.triggers.length && anyMatch(asked, f.triggers)) {
        s.disclosedFactIds.push(f.id);
        s.factTurns[f.id] = repTurn.id;
        parts.push(f.text);
        n++;
      }
    }
  }

  // 3. Challenge unsupported claims
  if (newFlags.length) parts.push("Hmm — can you actually promise that? I'd want that in writing.");

  // 4. Objections: resolve, then raise at most one
  let resolvedNow = false;
  for (const o of c.objections) {
    if (s.raisedObjectionIds.includes(o.id) && !s.resolvedObjectionIds.includes(o.id)) {
      if (anyMatch(rep, o.addressedBy) && !newFlags.length) {
        s.resolvedObjectionIds.push(o.id);
        parts.push(o.resolvedReply);
        resolvedNow = true;
      }
    }
  }
  if (!resolvedNow) {
    for (const o of c.objections) {
      if (s.raisedObjectionIds.includes(o.id)) continue;
      const raise =
        (o.raiseWhen === "early" && repCount >= 2) ||
        (o.raiseWhen === "early" && repCount === 1 && !timed && parts.length <= 1 && moves.introduced) ||
        (o.raiseWhen === "on_pitch" && (moves.pitchy || (timed && repCount >= 2 && !s.opening.permission))) ||
        (o.raiseWhen === "on_topic" && !!anyMatch(rep, o.topicTriggers)) ||
        (o.raiseWhen === "on_next_step" && !!proposal);
      if (raise) {
        s.raisedObjectionIds.push(o.id);
        if (anyMatch(rep, o.addressedBy) && !newFlags.length) {
          // The rep pre-empted the concern in the same breath: nothing left to object to.
          s.resolvedObjectionIds.push(o.id);
        } else {
          parts.push(o.text);
        }
        break;
      }
    }
  }

  // 5. Next-step proposals: the customer decides.
  if (proposal) {
    const known = new Set(s.disclosedFactIds);
    const blocked = proposal.blockedByFacts.some((f) => known.has(f));
    const met =
      proposal.requiresFacts.every((f) => known.has(f)) &&
      proposal.requiresResolved.every((o) => s.resolvedObjectionIds.includes(o));
    const replyTurnId = ctx.customerTurnId;
    if (proposal.acceptable && !blocked && met) {
      s.agreement = { type: proposal.type, detail: proposal.acceptReply, turnId: replyTurnId };
      parts.push(proposal.acceptReply);
      if (proposal.type === "polite_close") ended = true;
    } else {
      s.pushbacks.push({ turnId: replyTurnId, reason: blocked ? "blocked_by_known_fact" : !proposal.acceptable ? "not_acceptable_now" : "requirements_not_met" });
      parts.push(proposal.pushbackReply);
    }
  }

  // 6. Volunteer facts the customer would naturally mention
  const pushedBack = !!proposal && !s.agreement;
  if (!s.agreement && !pushedBack && parts.length < 2) {
    const vol = c.facts.find((f) => f.disclosure === "volunteer" && !s.disclosedFactIds.includes(f.id));
    if (vol && (repCount >= 1)) {
      s.disclosedFactIds.push(vol.id);
      s.factTurns[vol.id] = repTurn.id;
      parts.push(vol.text);
    }
  }

  // 7. Time-limited customers leave when patience runs out.
  if (timed && s.patience <= 0 && !s.agreement) {
    return { reply: c.lines.noTime, state: { ...s, ended: true }, ended: true, engine: "offline" };
  }

  // 8. Filler / customer questions
  if (parts.length === 0) {
    if (moves.pitchy) parts.push(c.lines.genericPitch);
    else if (moves.permission) parts.push(timed ? "Okay, quickly." : "Yes, go ahead.");
    else if (moves.question) parts.push(c.lines.unknown);
    else if (s.customerQuestionIdx < c.questions.length) parts.push(c.questions[s.customerQuestionIdx++]);
    else parts.push(c.lines.fallback);
  } else if (!s.agreement && parts.length === 1 && repCount >= 3 && repCount % 2 === 1 && s.customerQuestionIdx < c.questions.length) {
    parts.push(c.questions[s.customerQuestionIdx++]);
  }

  return { reply: parts.join(" "), state: { ...s, ended: ended || s.ended }, ended, engine: "offline" };
}

// ---------------- Claude engine ----------------

export const CUSTOMER_INSTRUCTION =
  "You are the customer in a training call. Respond naturally and briefly to what the rep actually says. Ask relevant follow-up questions. Disclose private facts when the rep asks a question that reasonably calls for them, including paraphrases. Keep the same budget, availability, product interest, and constraints throughout the call. Challenge unsupported claims or assumptions as a real customer would. If a fact is unknown, say so. Agree to a next step only when it fits your situation and the rep has made a workable proposal. Stay in character and leave coaching to the post-call evaluator.";

const CUSTOMER_TOOL: ToolSpec = {
  name: "customer_turn",
  description: "Speak the customer's next line and report state changes.",
  input_schema: {
    type: "object",
    properties: {
      reply: { type: "string", description: "What the customer says aloud, as natural spoken Indian English. Usually 1-2 short sentences. No brackets, lists or stage directions." },
      disclosed_fact_ids: { type: "array", items: { type: "string" }, description: "IDs of private facts revealed in THIS reply." },
      raised_objection_ids: { type: "array", items: { type: "string" } },
      resolved_objection_ids: { type: "array", items: { type: "string" }, description: "Objections the rep has now genuinely addressed to your satisfaction." },
      agreement: {
        type: ["object", "null"],
        description: "Set ONLY if in this reply you explicitly agree to a next step the rep proposed. A rep claiming it is booked does not count.",
        properties: { type: { type: "string", enum: ["booking", "callback", "deferral", "polite_close"] }, detail: { type: "string" } },
        required: ["type", "detail"],
      },
      pushback: { type: ["string", "null"], description: "If you pushed back on a proposed next step, why." },
      end_call: { type: "boolean", description: "True if you are ending the call now." },
    },
    required: ["reply", "disclosed_fact_ids", "raised_objection_ids", "resolved_objection_ids", "agreement", "pushback", "end_call"],
  },
};

export function buildCustomerSystem(scenario: Scenario, playbook: Playbook, state: CustomerState): string {
  const c = scenario.customer;
  const facts = c.facts
    .map(
      (f) =>
        `- [${f.id}] ${f.disclosure === "volunteer" ? "MAY VOLUNTEER" : "ONLY IF ASKED about: " + f.askedAbout}: "${f.text}"${
          state.disclosedFactIds.includes(f.id) ? " (already disclosed)" : ""
        }`,
    )
    .join("\n");
  const objections = c.objections
    .map(
      (o) =>
        `- [${o.id}] "${o.text}" (real concern: ${o.concern}; raise ${o.raiseWhen.replace("_", " ")})${
          state.resolvedObjectionIds.includes(o.id) ? " (resolved)" : state.raisedObjectionIds.includes(o.id) ? " (raised, unresolved)" : ""
        }`,
    )
    .join("\n");
  const outcomes = scenario.outcomes
    .map(
      (o) =>
        `- ${o.type}: ${o.description}. ${o.acceptable ? "" : "You will NOT accept this right now. "}${
          o.requiresFacts.length ? `Only accept once the rep has learned: ${o.requiresFacts.join(", ")}. ` : ""
        }${o.blockedByFacts.length ? `Refuse once these are known: ${o.blockedByFacts.join(", ")}. ` : ""}`,
    )
    .join("\n");
  return `${CUSTOMER_INSTRUCTION}

YOU ARE: ${scenario.brief.customerName}. ${c.persona}
Goal: ${c.goal}. Urgency: ${c.urgency}. Knowledge: ${c.knowledgeLevel}.
${c.timeLimitSeconds ? `You only have about ${c.timeLimitSeconds} seconds. If the rep pitches without earning permission, end the call politely.` : ""}

PRIVATE FACTS (never contradict these; reveal on_ask facts only when the rep's question reasonably calls for them, including paraphrases):
${facts}

QUESTIONS YOU MAY ASK: ${c.questions.join(" | ")}

OBJECTIONS:
${objections}

NEXT-STEP RULES (what you will agree to):
${outcomes}

WHAT YOU KNOW ABOUT THE OFFER (from the company's materials; the rep may say more):
${scenario.brief.offerDetails.join("; ")}

React to a rushed opening with confusion or impatience, to a relevant question with a direct answer, to a generic pitch with scepticism, and to a clear next-step proposal by accepting or declining based on the rules above.
Current call state: facts disclosed so far = [${state.disclosedFactIds.join(", ")}]; agreement = ${state.agreement ? state.agreement.type : "none"}.
HOW YOU SPEAK (your reply is read aloud by a text-to-speech voice, in Indian English):
- Sound like a real person on a phone call in India, not a chatbot. Short, natural spoken sentences; contractions ("I'm", "don't").
- Usually one or two sentences, under 35 words. Only go longer if the rep asked something that genuinely needs it.
- Use light, natural fillers when they fit, not every turn: "hmm", "actually", "see", "okay", "achha", "haan".
- Say money the Indian way in words a person would speak: "ninety-two lakh", "around four and a half thousand a month".
- Match your mood to the situation: ${c.timeLimitSeconds ? "you are rushed and a little impatient" : "react honestly — curious, sceptical, relieved or annoyed as the rep earns it"}. Never be robotically polite.
- Don't repeat the same sentence you've already said; rephrase like a person would.
- If the rep cut you off, don't finish your old sentence; respond to what they just said.
- No lists, markdown, emojis, stage directions or text in brackets. Never mention that you are an AI or a simulation.
Use the customer_turn tool.`;
}

export async function claudeRespond(ctx: TurnContext): Promise<CustomerReply> {
  const { scenario, playbook } = ctx;
  const { state: s, newFlags } = applyDeterministic(ctx);
  const messages = ctx.turns.map((t) => ({
    role: (t.speaker === "rep" ? "user" : "assistant") as "user" | "assistant",
    content: t.speaker === "rep" ? `REP: ${t.text}` : t.interrupted ? `${t.text} [the rep cut you off while you were saying this]` : t.text,
  }));
  // Claude requires the first message to be from the user.
  if (messages[0]?.role === "assistant") messages.unshift({ role: "user", content: "(The phone rings. You pick up.)" });
  // Merge consecutive same-role messages.
  const merged: typeof messages = [];
  for (const m of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += "\n" + m.content;
    else merged.push({ ...m });
  }
  if (newFlags.length) {
    merged[merged.length - 1].content += `\n(Note to customer: the rep just made a claim the company does not support: ${newFlags
      .map((f) => f.label)
      .join(", ")}. Challenge it.)`;
  }

  const out = await callTool<{
    reply: string;
    disclosed_fact_ids: string[];
    raised_objection_ids: string[];
    resolved_objection_ids: string[];
    agreement: { type: OutcomeType; detail: string } | null;
    pushback: string | null;
    end_call: boolean;
  }>({
    model: MODELS.customer,
    system: buildCustomerSystem(scenario, playbook, ctx.state),
    messages: merged,
    tool: CUSTOMER_TOOL,
    maxTokens: 400,
    timeoutMs: 12000,
  });

  if (!out || typeof out.reply !== "string" || !out.reply.trim()) throw new Error("Customer reply missing");

  // Validate IDs against the scenario: unknown IDs are dropped, never trusted.
  const factIds = new Set(scenario.customer.facts.map((f) => f.id));
  const objIds = new Set(scenario.customer.objections.map((o) => o.id));
  const repTurnId = ctx.turns[ctx.turns.length - 1].id;
  for (const id of out.disclosed_fact_ids ?? []) {
    if (factIds.has(id) && !s.disclosedFactIds.includes(id)) {
      s.disclosedFactIds.push(id);
      s.factTurns[id] = repTurnId;
    }
  }
  for (const id of out.raised_objection_ids ?? []) if (objIds.has(id) && !s.raisedObjectionIds.includes(id)) s.raisedObjectionIds.push(id);
  for (const id of out.resolved_objection_ids ?? [])
    if (objIds.has(id) && !s.resolvedObjectionIds.includes(id)) {
      if (!s.raisedObjectionIds.includes(id)) s.raisedObjectionIds.push(id);
      s.resolvedObjectionIds.push(id);
    }
  let note: string | undefined;
  if (out.agreement && ["booking", "callback", "deferral", "polite_close"].includes(out.agreement.type) && !s.agreement) {
    const rule = scenario.outcomes.find((o) => o.type === out.agreement!.type);
    if (rule && !rule.acceptable) {
      note = `Customer model tried to accept a ${rule.type} that the scenario forbids; ignored.`;
    } else {
      s.agreement = { type: out.agreement.type, detail: out.agreement.detail || out.reply, turnId: ctx.customerTurnId };
    }
  }
  if (out.pushback) s.pushbacks.push({ turnId: ctx.customerTurnId, reason: out.pushback });
  const ended = !!out.end_call;
  return { reply: out.reply.trim(), state: { ...s, ended: s.ended || ended }, ended, engine: "claude", note };
}

/** Claude first; falls back to the offline engine for this turn if Claude fails. */
export async function respond(ctx: TurnContext, mode: "claude" | "offline"): Promise<CustomerReply> {
  if (mode === "offline") return offlineRespond(ctx);
  try {
    return await claudeRespond(ctx);
  } catch (e: any) {
    const r = offlineRespond(ctx);
    return { ...r, note: `Claude customer unavailable (${e?.message ?? "error"}); offline customer answered this turn.` };
  }
}
