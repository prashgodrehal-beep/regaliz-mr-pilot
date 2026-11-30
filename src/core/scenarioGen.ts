/**
 * Recording-to-scenario workflow:
 *   parse transcript → manager fixes speakers/text → redact → extract patterns →
 *   flag playbook conflicts → draft 3 fictional variants → manager edits → publish.
 *
 * Source material is never copied into scenarios verbatim except as redacted patterns,
 * and every AI-invented detail is listed in provenance.fictionalFields.
 */
import { z } from "zod";
import type { Playbook, Scenario, Source, SourceLine } from "./types";
import { ScenarioSchema } from "./types";
import { anyMatch, detectFlags, norm } from "./text";
import { MODELS, callTool } from "./ai";
import { SEED_SCENARIOS } from "./seeds";

// ---------- Parsing ----------

const SPEAKER_MAP: Record<string, SourceLine["speaker"]> = {
  rep: "rep", agent: "rep", sales: "rep", caller: "rep", executive: "rep", advisor: "rep", rm: "rep", "speaker 1": "rep", "spk_0": "rep",
  customer: "customer", client: "customer", buyer: "customer", lead: "customer", prospect: "customer", homeowner: "customer", "speaker 2": "customer", "spk_1": "customer",
};

function toSeconds(ts: string): number {
  const parts = ts.split(":").map((p) => parseFloat(p.replace(",", ".")));
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

/** Accepts "Rep: …", "[00:12] Agent: …", WebVTT and SRT. Unknown speakers are left for the manager to fix. */
export function parseTranscript(raw: string): SourceLine[] {
  const lines: SourceLine[] = [];
  const text = raw.replace(/\r/g, "").replace(/^WEBVTT.*\n/, "");
  const blocks = text.split(/\n{2,}/);
  const isCueFormat = /-->/.test(text);
  let n = 0;
  const push = (speakerRaw: string | null, t: number | null, body: string) => {
    const b = body.trim();
    if (!b) return;
    const key = speakerRaw ? norm(speakerRaw) : "";
    const speaker = SPEAKER_MAP[key] ?? (key ? (/(rep|agent|sales|exec)/.test(key) ? "rep" : /(cust|client|buyer|lead)/.test(key) ? "customer" : "unknown") : "unknown");
    lines.push({ id: `L${++n}`, speaker, t, text: b });
  };
  if (isCueFormat) {
    for (const block of blocks) {
      const m = block.match(/(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}|\d{1,2}:\d{2}(?::\d{2})?)\s*-->/);
      const body = block.split("\n").filter((l) => !/-->/.test(l) && !/^\d+$/.test(l.trim())).join(" ");
      const sp = body.match(/^<v\s+([^>]+)>(.*)$/) ?? body.match(/^([A-Za-z][\w ]{0,20}):\s*(.*)$/);
      push(sp ? sp[1] : null, m ? toSeconds(m[1]) : null, sp ? sp[2].replace(/<\/v>/, "") : body);
    }
  } else {
    for (const l of text.split("\n")) {
      const m = l.match(/^\s*(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*)?([A-Za-z][\w .]{0,20}?)\s*[:\-–]\s+(.+)$/);
      if (m) push(m[2], m[1] ? toSeconds(m[1]) : null, m[3]);
      else if (l.trim() && lines.length) lines[lines.length - 1].text += " " + l.trim();
      else if (l.trim()) push(null, null, l);
    }
  }
  return lines;
}

// ---------- Redaction ----------

export interface RedactionSuggestion {
  lineId: string;
  match: string;
  kind: "PHONE" | "EMAIL" | "NAME" | "ADDRESS" | "ID";
}

const PII: { kind: RedactionSuggestion["kind"]; re: RegExp }[] = [
  { kind: "EMAIL", re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { kind: "PHONE", re: /(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}\b|(?:\+?91[\s-]?|0)?[6-9]\d{2}[\s-]?\d{3}[\s-]?\d{4}\b|\b0\d{2,4}[\s-]?\d{6,8}\b/g },
  { kind: "ID", re: /\b[A-Z]{5}\d{4}[A-Z]\b|\b\d{4}\s?\d{4}\s?\d{4}\b/g }, // PAN / Aadhaar-like
  { kind: "ADDRESS", re: /\b(?:flat|house|plot|h\.?\s?no\.?|door)\s*(?:no\.?|number)?\s*[\w/-]*\d[\w/-]*(?:,?\s+[A-Z][\w]+){0,3}/gi },
  { kind: "ADDRESS", re: /\b\d{6}\b/g }, // PIN code
  { kind: "NAME", re: /\b(?:[Tt]his is|[Mm]y name is|I am|I'm|[Ss]peaking with|[Tt]alking to|[Mm]r\.?|[Mm]rs\.?|[Mm]s\.?|[Dd]r\.?|[Hh]i|[Hh]ello|[Dd]ear)\.?\s+(?!(?:Mr|Mrs|Ms|Dr)\b)([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/g },
];

export function suggestRedactions(lines: SourceLine[]): RedactionSuggestion[] {
  const out: RedactionSuggestion[] = [];
  for (const l of lines) {
    for (const { kind, re } of PII) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(l.text))) {
        const match = kind === "NAME" ? m[1] : m[0];
        if (kind === "NAME" && /^(Calling|Just|Sorry|From|Here|Fine|Good|Sir|Madam|Ma'am|There|Everyone|Yes|Okay|Ok|Speaking)$/.test(match.split(" ")[0])) continue;
        out.push({ lineId: l.id, match, kind });
      }
    }
  }
  return out;
}

export function applyRedactions(lines: SourceLine[], suggestions: RedactionSuggestion[]): SourceLine[] {
  return lines.map((l) => {
    let text = l.text;
    for (const s of suggestions.filter((x) => x.lineId === l.id)) text = text.split(s.match).join(`[${s.kind}]`);
    return { ...l, text };
  });
}

/** Hard gate: obvious contact details must be gone before generation. */
export function residualPII(lines: SourceLine[]): RedactionSuggestion[] {
  return suggestRedactions(lines).filter((s) => s.kind === "PHONE" || s.kind === "EMAIL" || s.kind === "ID");
}

// ---------- Extraction ----------

export interface Extraction {
  customerIntent: string;
  openingResponses: string[];
  productQuestions: string[];
  objections: string[];
  hiddenConstraints: string[];
  turningPoints: string[];
  actualOutcome: string;
  outcomeType: "booking" | "callback" | "deferral" | "polite_close";
}

const RX = {
  intent: /(want|looking|interested|need|enquir|inquir|thinking of|planning)/,
  objection: /(expensive|costly|cheaper|too much|not sure|worried|concern|\bbut\b|guarantee|other quote|compar|think about|hidden|extra charge|over (my )?budget|can'?t afford)/,
  constraint: /(society|secretary|wife|husband|family|loan|approv|landlord|permission|budget|only|can'?t|cannot|lease|cap|max|limit|weekend|sunday|saturday|office|travel)/,
  turning: /(okay|ok|that makes sense|fair|fine|alright|sure|let'?s do|sounds good)/,
};

export function extractOffline(lines: SourceLine[]): Extraction {
  const cust = lines.filter((l) => l.speaker === "customer");
  const all = lines.map((l) => l.text).join(" ").toLowerCase();
  const last = lines.slice(-4).map((l) => l.text).join(" ");
  const outcomeType: Extraction["outcomeType"] = /(visit|survey|see you (on|at)|booked|come (on|at))/i.test(last)
    ? "booking"
    : /(check with|after (you|the)|once|get back|follow up)/i.test(last)
      ? "deferral"
      : /(call (you|me) (back|later|tomorrow|at|after))/i.test(last)
        ? "callback"
        : /(not interested|no thanks|bye)/i.test(last) && !/(call|visit)/i.test(all.slice(-200))
          ? "polite_close"
          : "callback";
  return {
    customerIntent: cust.find((l) => RX.intent.test(norm(l.text)))?.text ?? cust[0]?.text ?? "",
    openingResponses: cust.slice(0, 2).map((l) => l.text),
    productQuestions: cust.filter((l) => l.text.includes("?")).map((l) => l.text).slice(0, 4),
    objections: cust.filter((l) => RX.objection.test(norm(l.text))).map((l) => l.text).slice(0, 3),
    hiddenConstraints: cust.filter((l) => RX.constraint.test(norm(l.text)) && !l.text.includes("?")).map((l) => l.text).slice(0, 3),
    turningPoints: cust.filter((l) => RX.turning.test(norm(l.text))).map((l) => l.text).slice(0, 3),
    actualOutcome: last,
    outcomeType,
  };
}

export function findDiscrepancies(lines: SourceLine[], playbook: Playbook): Source["discrepancies"] {
  const out: Source["discrepancies"] = [];
  for (const l of lines.filter((x) => x.speaker === "rep")) {
    for (const f of detectFlags(l.text, playbook)) out.push({ lineId: l.id, issue: `Conflicts with playbook: ${f.label} (“${f.quote}”)` });
    const prices = l.text.match(/₹\s?[\d.,]+\s?(lakh|lac|l|k|crore)?/gi) ?? [];
    for (const p of prices) {
      const digits = p.replace(/[^\d.]/g, "");
      const known = [playbook.pricingGuidance, ...playbook.productFacts, ...playbook.approvedClaims].join(" ").replace(/,/g, "");
      if (digits && !known.includes(digits)) out.push({ lineId: l.id, issue: `Price “${p}” is not in the approved playbook — review before using.` });
    }
  }
  return out;
}

// ---------- Variant generation (offline) ----------

const FICTIONAL_NAMES = ["Kavya Rao", "Arjun Mehta", "Neha Sharma", "Vikram Desai", "Ritu Bansal", "Farhan Qureshi", "Lakshmi Menon", "Gaurav Sethi", "Ananya Ghosh"];
const STOP = new Set("about after again also because before being could doesn't don't every going have just know like make maybe more much need only other really should some than that their them then there these they thing think this those very want what when where which while will with would your yours actually right okay".split(" "));
const SYNONYMS: Record<string, string[]> = {
  society: ["society", "secretary", "rwa", "association", "permission", "approv", "terrace", "roof", "who (owns|controls|manages)"],
  secretary: ["secretary", "society", "approv", "permission"],
  wife: ["wife", "husband", "spouse", "family", "decid", "together", "(who|anyone) else"],
  husband: ["wife", "husband", "spouse", "family", "decid", "together", "(who|anyone) else"],
  budget: ["budget", "afford", "range", "spend", "how much"],
  lakh: ["budget", "afford", "range", "spend", "how much"],
  loan: ["loan", "financ", "emi", "bank"],
  lease: ["lease", "rent", "move", "how soon", "timeline", "urgent"],
  weekend: ["weekend", "saturday", "sunday", "when (can|could|would)", "available", "free"],
  office: ["office", "work", "commut", "location"],
};

function triggersFor(line: string): string[] {
  const ws = norm(line).replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w.length >= 5 && !STOP.has(w));
  const t = new Set<string>();
  for (const w of ws) {
    for (const [k, syn] of Object.entries(SYNONYMS)) if (w.startsWith(k)) syn.forEach((s) => t.add(s));
  }
  ws.slice(0, 4).forEach((w) => t.add(w.slice(0, Math.max(5, w.length - 2))));
  return Array.from(t);
}

const OUTCOME_PATTERNS = {
  booking: ["(site )?visit|survey|come (over|by|and see)|book|schedul|appointment|demo|meeting"],
  callback: ["call (you )?back|callback|call you (later|tomorrow|this evening|at|after)|speak (again )?later"],
  deferral: ["check with|after (you|the)|once (you|they|the)|get back to|follow up|let me (check|find)|shortlist|options"],
  polite_close: ["thanks for your time|have a (good|great|nice)|i won'?t (keep|take)"],
};

function makeOutcomes(best: Extraction["outcomeType"], gateFacts: string[], blockBooking: boolean): Scenario["outcomes"] {
  const q = (t: string) => (t === best ? 1 : t === "polite_close" ? 0.2 : 0.55);
  return (["booking", "callback", "deferral", "polite_close"] as const).map((type) => ({
    type,
    description:
      type === "booking"
        ? "Book the visit/survey/meeting with a confirmed time."
        : type === "callback"
          ? "Agree a specific callback time."
          : type === "deferral"
            ? "Follow up after the customer resolves a constraint; agree owner and timing."
            : "Close politely when there is no fit.",
    requiresFacts: type === best ? gateFacts : [],
    requiresResolved: [],
    blockedByFacts: [],
    acceptable: !(type === "booking" && blockBooking),
    proposalPatterns: OUTCOME_PATTERNS[type],
    acceptReply:
      type === "booking" ? "Okay, let's fix that time." : type === "callback" ? "Yes, call me then." : type === "deferral" ? "Yes, let me check that and you follow up with me." : "Okay, thanks.",
    pushbackReply: type === "booking" ? "Hold on — I'm not ready to commit to that yet." : "Hmm, I'm not sure about that yet.",
    quality: q(type),
  }));
}

export function generateVariantsOffline(source: Source, playbook: Playbook, ex: Extraction): Scenario[] {
  const now = new Date().toISOString();
  const template = SEED_SCENARIOS.find((s) => s.playbookId === playbook.id) ?? SEED_SCENARIOS[0];
  const constraintFacts = ex.hiddenConstraints.map((c, i) => ({
    id: `constraint_${i + 1}`,
    label: c.length > 60 ? c.slice(0, 57) + "…" : c,
    text: c,
    disclosure: "on_ask" as const,
    askedAbout: `The constraint behind: “${c.slice(0, 60)}”`,
    triggers: triggersFor(c),
    critical: i === 0,
  }));
  const objections = ex.objections.slice(0, 2).map((o, i) => ({
    id: `objection_${i + 1}`,
    text: o,
    concern: "Inferred from the source call — edit to state the real concern.",
    raiseWhen: (i === 0 ? "early" : "on_pitch") as "early" | "on_pitch",
    topicTriggers: [],
    addressedBy: ["includ", "compar", "explain", "understand", "estimate", "depends", "in writing", "check", "confirm", "can'?t (promise|guarantee)"],
    resolvedReply: "Okay, that helps.",
  }));
  const questions = ex.productQuestions.length ? ex.productQuestions : template.customer.questions;
  const base = (k: number, patch: Partial<Scenario>): Scenario =>
    ScenarioSchema.parse({
      ...template,
      id: `sc-${source.id}-${k}`,
      orgId: source.orgId,
      title: `${source.title} — variant ${k}`,
      version: 1,
      status: "draft",
      playbookId: playbook.id,
      playbookVersion: playbook.version,
      industry: playbook.industry,
      product: playbook.product,
      brief: {
        customerName: FICTIONAL_NAMES[(source.id.length * 3 + k) % FICTIONAL_NAMES.length],
        inquirySource: "Website inquiry (fictional)",
        customerRequest: `“${ex.customerIntent.slice(0, 120)}”`,
        offerDetails: playbook.productFacts.slice(0, 3),
      },
      customer: {
        ...template.customer,
        persona: "Based on the source call. Edit to sharpen.",
        goal: ex.customerIntent || template.customer.goal,
        openingLine: "Hello?",
        timeLimitSeconds: undefined,
        facts: constraintFacts,
        questions,
        objections,
        lines: {
          rushedOpening: ex.openingResponses[0] ? "Sorry, who is this?" : template.customer.lines.rushedOpening,
          goodOpening: ex.openingResponses[0] ?? "Yes, tell me.",
          genericPitch: "Okay, but how does that help me?",
          unknown: "I'm not sure about that.",
          noTime: "Sorry, I have to go.",
          fallback: "Hmm, okay.",
        },
      },
      provenance: {
        sourceId: source.id,
        basedOnPattern: "",
        fictionalFields: ["Customer name", "Inquiry source", "Persona wording", "Customer reply lines", "Outcome rules (inferred)"],
        seed: false,
      },
      createdAt: now,
      updatedAt: now,
      ...patch,
    });

  const gate = constraintFacts.filter((f) => f.critical).map((f) => f.id);
  const hasConstraint = gate.length > 0;
  return [
    base(1, {
      title: `${source.title} — Replay`,
      difficulty: "medium",
      targetSkill: "next_step",
      callObjective: `Replay the original call's pattern and reach the outcome it reached (${ex.outcomeType.replace("_", " ")}), earning it properly.`,
      outcomes: makeOutcomes(ex.outcomeType, [], false),
      bestOutcome: ex.outcomeType,
      provenance: {
        sourceId: source.id,
        basedOnPattern: `Same intent, objections and outcome as the source call (${ex.outcomeType}).`,
        fictionalFields: ["Customer name", "Inquiry source", "Persona wording", "Customer reply lines"],
        seed: false,
      },
    }),
    base(2, {
      title: `${source.title} — Hidden constraint`,
      difficulty: "hard",
      targetSkill: hasConstraint ? "discovery" : objections.length ? "objections" : "product",
      callObjective: hasConstraint
        ? "Uncover the constraint before proposing a next step; agree a follow-up that respects it."
        : "Handle the customer's objection before proposing a next step.",
      outcomes: makeOutcomes(hasConstraint ? "deferral" : "booking", gate, hasConstraint),
      bestOutcome: hasConstraint ? "deferral" : "booking",
      provenance: {
        sourceId: source.id,
        basedOnPattern: hasConstraint
          ? `Turning point from the source: “${constraintFacts[0].text.slice(0, 80)}” — revealed only if asked; booking blocked until resolved.`
          : "Objection from the source call raised early.",
        fictionalFields: ["Customer name", "Inquiry source", "Booking is blocked until the constraint is resolved (invented rule)", "Customer reply lines"],
        seed: false,
      },
    }),
    base(3, {
      title: `${source.title} — Time-pressed`,
      difficulty: "easy",
      targetSkill: "opening",
      callObjective: "Earn permission in the first 30 seconds or agree a specific callback.",
      customer: {
        ...template.customer,
        persona: "Same customer intent as the source, but busy when you call (invented).",
        goal: ex.customerIntent || template.customer.goal,
        openingLine: "Hello? I'm a bit busy right now — what is it?",
        timeLimitSeconds: 60,
        facts: [
          {
            id: "callback_time",
            label: "Free this evening (fictional)",
            text: "Call me after 7 this evening.",
            disclosure: "on_ask",
            askedAbout: "A better time to talk",
            triggers: ["better time", "when (can|could|should) (i|we) (call|speak)", "call (you )?back", "later", "evening", "what time"],
            critical: true,
          },
          ...constraintFacts,
        ],
        questions,
        objections: [],
        lines: {
          rushedOpening: "Sorry, who is this? I don't have time for a pitch.",
          goodOpening: "Oh, right. Quickly, please.",
          genericPitch: "I really can't do the full pitch now.",
          unknown: "Not sure.",
          noTime: "Sorry, I have to go. Bye.",
          fallback: "Okay, anything else?",
        },
      },
      outcomes: makeOutcomes("callback", ["callback_time"], false),
      bestOutcome: "callback",
      provenance: {
        sourceId: source.id,
        basedOnPattern: "Source customer's intent, with an invented time constraint at the opening.",
        fictionalFields: ["Customer name", "Busy at time of call", "Free after 7 pm", "Customer reply lines"],
        seed: false,
      },
    }),
  ];
}

// ---------- Claude generation ----------

const GEN_TOOL = {
  name: "draft_scenarios",
  description: "Return the extraction, playbook discrepancies and exactly three practice scenario variants.",
  input_schema: {
    type: "object",
    properties: {
      extraction: {
        type: "object",
        properties: {
          customerIntent: { type: "string" },
          openingResponses: { type: "array", items: { type: "string" } },
          productQuestions: { type: "array", items: { type: "string" } },
          objections: { type: "array", items: { type: "string" } },
          hiddenConstraints: { type: "array", items: { type: "string" } },
          turningPoints: { type: "array", items: { type: "string" } },
          actualOutcome: { type: "string" },
          outcomeType: { type: "string", enum: ["booking", "callback", "deferral", "polite_close"] },
        },
        required: ["customerIntent", "openingResponses", "productQuestions", "objections", "hiddenConstraints", "turningPoints", "actualOutcome", "outcomeType"],
      },
      discrepancies: { type: "array", items: { type: "object", properties: { lineId: { type: "string" }, issue: { type: "string" } }, required: ["lineId", "issue"] } },
      variants: { type: "array", minItems: 3, maxItems: 3, items: { type: "object" } },
    },
    required: ["extraction", "discrepancies", "variants"],
  },
};

const VariantShape = ScenarioSchema.pick({
  title: true,
  difficulty: true,
  callObjective: true,
  targetSkill: true,
  brief: true,
  customer: true,
  outcomes: true,
  bestOutcome: true,
}).extend({ basedOnPattern: z.string(), fictionalFields: z.array(z.string()) });

export async function generateWithClaude(
  source: Source,
  playbook: Playbook,
): Promise<{ extraction: Extraction; discrepancies: Source["discrepancies"]; variants: Scenario[]; notes: string[] }> {
  const example = SEED_SCENARIOS.find((s) => s.playbookId === playbook.id) ?? SEED_SCENARIOS[0];
  const { id, orgId, version, status, playbookId, playbookVersion, rubricId, rubricVersion, industry, product, provenance, createdAt, updatedAt, ...exampleShape } = example;
  const out = await callTool<any>({
    model: MODELS.generator,
    system:
      "You design sales-call practice scenarios from approved, redacted call transcripts. The approved playbook is the source of truth; the transcript only shows how conversations unfold. Use fictional customer identities. Never copy names or contact details. Every invented detail must be listed in fictionalFields. Regex fields (triggers, topicTriggers, addressedBy, proposalPatterns) are lowercase JavaScript regex sources and must include natural paraphrases.",
    messages: [
      {
        role: "user",
        content: `PLAYBOOK (${playbook.company}, ${playbook.product}):
Facts: ${playbook.productFacts.join(" | ")}
Approved claims: ${playbook.approvedClaims.join(" | ")}
Pricing: ${playbook.pricingGuidance}
Prohibited claims: ${playbook.prohibitedClaims.map((c) => c.label).join(" | ")}
Acceptable next steps: ${playbook.acceptableNextSteps.join(" | ")}

REDACTED TRANSCRIPT:
${source.lines.map((l) => `${l.id} ${l.speaker.toUpperCase()}: ${l.text}`).join("\n")}

1) Extract intent, opening responses, product questions, objections, hidden constraints, turning points and the actual outcome.
2) List any rep statements that conflict with the playbook (lineId + issue).
3) Draft THREE distinct variants that each practise a different skill. Each variant is a JSON object with exactly these keys: title, difficulty, callObjective, targetSkill, brief, customer, outcomes, bestOutcome, basedOnPattern (which call pattern it is based on), fictionalFields (every invented detail).
Follow this example's structure exactly (values are only an example):
${JSON.stringify(exampleShape, null, 1)}`,
      },
    ],
    tool: GEN_TOOL as any,
    maxTokens: 12000,
    timeoutMs: 120000,
  });

  const notes: string[] = [];
  const offlineEx = extractOffline(source.lines);
  const extraction: Extraction = { ...offlineEx, ...(out?.extraction ?? {}) };
  const lineIds = new Set(source.lines.map((l) => l.id));
  const discrepancies = [
    ...findDiscrepancies(source.lines, playbook),
    ...((out?.discrepancies ?? []) as Source["discrepancies"]).filter((d) => lineIds.has(d.lineId)),
  ];
  const fallback = generateVariantsOffline(source, playbook, extraction);
  const now = new Date().toISOString();
  const variants: Scenario[] = [0, 1, 2].map((i) => {
    const v = VariantShape.safeParse(out?.variants?.[i]);
    if (!v.success) {
      notes.push(`Variant ${i + 1} from Claude failed validation (${v.error.issues[0]?.path.join(".")}: ${v.error.issues[0]?.message}); used the rule-based draft instead.`);
      return fallback[i];
    }
    const { basedOnPattern, fictionalFields, ...rest } = v.data;
    return ScenarioSchema.parse({
      ...rest,
      id: `sc-${source.id}-${i + 1}`,
      orgId: source.orgId,
      version: 1,
      status: "draft",
      playbookId: playbook.id,
      playbookVersion: playbook.version,
      rubricId: example.rubricId,
      rubricVersion: example.rubricVersion,
      industry: playbook.industry,
      product: playbook.product,
      provenance: { sourceId: source.id, basedOnPattern, fictionalFields, seed: false },
      createdAt: now,
      updatedAt: now,
    });
  });
  return { extraction, discrepancies, variants, notes };
}

export function hasMatch(text: string, patterns: string[]) {
  return !!anyMatch(text, patterns);
}
