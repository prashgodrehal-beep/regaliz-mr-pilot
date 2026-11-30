/**
 * Core data model for GrowthAspire Voice Practice.
 *
 * Everything a client customises (playbook, scenarios, rubric) is plain data
 * validated by these schemas. The engine never hard-codes an industry.
 */
import { z } from "zod";

// ---------- Playbook (source of truth for what reps may say) ----------

export const ScriptBehaviourSchema = z.object({
  id: z.string(),
  label: z.string(), // "Identify yourself and the company"
  description: z.string().default(""),
  mandatory: z.boolean().default(false),
  /** If set, the rep must say this wording (normalised match). Otherwise paraphrases count. */
  exactWording: z.string().optional(),
});

export const ProhibitedClaimSchema = z.object({
  id: z.string(),
  label: z.string(), // "Unsupported savings guarantee"
  /** Regex sources (case-insensitive) that indicate the claim was made. */
  patterns: z.array(z.string()),
  severity: z.enum(["warning", "critical"]).default("critical"),
});

export const PlaybookSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  version: z.number().int().positive(),
  name: z.string(),
  industry: z.string(),
  company: z.string(),
  product: z.string(),
  productFacts: z.array(z.string()),
  approvedClaims: z.array(z.string()),
  pricingGuidance: z.string(),
  requiredDisclosures: z.array(ScriptBehaviourSchema),
  commonObjections: z.array(z.string()),
  acceptableNextSteps: z.array(z.string()),
  scriptBehaviours: z.array(ScriptBehaviourSchema),
  prohibitedClaims: z.array(ProhibitedClaimSchema),
  updatedAt: z.string(),
});
export type Playbook = z.infer<typeof PlaybookSchema>;

// ---------- Rubric ----------

export const CriterionIdSchema = z.enum([
  "opening",
  "discovery",
  "product",
  "objections",
  "next_step",
  "voice",
]);
export type CriterionId = z.infer<typeof CriterionIdSchema>;

export const RubricSchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  name: z.string(),
  criteria: z.array(
    z.object({
      id: CriterionIdSchema,
      label: z.string(),
      maxPoints: z.number().int().positive(),
      description: z.string(),
    }),
  ),
  /** Optional caps. Applied only when the approved rubric defines them. */
  caps: z
    .array(
      z.object({
        flagId: z.string(), // prohibited claim id
        criterion: CriterionIdSchema,
        maxPoints: z.number().int().nonnegative(),
        reason: z.string(),
      }),
    )
    .default([]),
});
export type Rubric = z.infer<typeof RubricSchema>;

// ---------- Scenario ----------

export const FactSchema = z.object({
  id: z.string(),
  label: z.string(), // short manager-facing label: "Society controls terrace access"
  /** What the customer says when this comes out. */
  text: z.string(),
  /** volunteer = customer may bring it up; on_ask = only when the rep asks a relevant question. */
  disclosure: z.enum(["volunteer", "on_ask"]),
  /** What kind of question should unlock it (used by Claude). */
  askedAbout: z.string(),
  /** Regex sources used by the offline customer to recognise relevant questions, including paraphrases. */
  triggers: z.array(z.string()).default([]),
  /** Facts that matter for the outcome rules. */
  critical: z.boolean().default(false),
});
export type Fact = z.infer<typeof FactSchema>;

export const ObjectionSchema = z.object({
  id: z.string(),
  text: z.string(), // what the customer says
  concern: z.string(), // the real concern underneath
  /** When the customer raises it. */
  raiseWhen: z.enum(["early", "on_pitch", "on_next_step", "on_topic"]),
  topicTriggers: z.array(z.string()).default([]),
  /** Regex sources that show the rep addressed the concern (offline mode). */
  addressedBy: z.array(z.string()).default([]),
  /** What the customer says once satisfied. */
  resolvedReply: z.string().default("Okay, that makes sense."),
});
export type Objection = z.infer<typeof ObjectionSchema>;

export const OutcomeTypeSchema = z.enum(["booking", "callback", "deferral", "polite_close"]);
export type OutcomeType = z.infer<typeof OutcomeTypeSchema>;

export const OutcomeRuleSchema = z.object({
  type: OutcomeTypeSchema,
  description: z.string(),
  /** Fact ids that must have been established before the customer accepts this outcome. */
  requiresFacts: z.array(z.string()).default([]),
  /** Objection ids that must be resolved first. */
  requiresResolved: z.array(z.string()).default([]),
  /** Once any of these facts is known, the customer refuses this outcome (e.g. a visit above budget). */
  blockedByFacts: z.array(z.string()).default([]),
  /** Customer accepts this outcome at all? (e.g. a booking may be impossible) */
  acceptable: z.boolean().default(true),
  /** Regex sources recognising a proposal of this outcome (offline mode). */
  proposalPatterns: z.array(z.string()).default([]),
  /** Customer's acceptance line. */
  acceptReply: z.string(),
  /** Customer's pushback when proposed too early / not acceptable. */
  pushbackReply: z.string(),
  /** Points for next-step judgment when the customer agrees to this outcome (0-1 of max). */
  quality: z.number().min(0).max(1),
});
export type OutcomeRule = z.infer<typeof OutcomeRuleSchema>;

export const ScenarioSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  title: z.string(),
  version: z.number().int().positive(),
  status: z.enum(["draft", "published", "archived"]),
  playbookId: z.string(),
  playbookVersion: z.number().int().positive(),
  rubricId: z.string(),
  rubricVersion: z.number().int().positive(),

  industry: z.string(),
  product: z.string(),
  difficulty: z.enum(["easy", "medium", "hard"]),
  callObjective: z.string(),
  targetSkill: z.enum(["opening", "discovery", "product", "objections", "next_step"]),

  brief: z.object({
    customerName: z.string(),
    inquirySource: z.string(),
    customerRequest: z.string(),
    offerDetails: z.array(z.string()),
  }),

  customer: z.object({
    persona: z.string(),
    goal: z.string(),
    urgency: z.string(),
    knowledgeLevel: z.string(),
    openingLine: z.string(),
    /** Busy-customer scenarios: seconds the customer gives before insisting on ending. */
    timeLimitSeconds: z.number().int().positive().optional(),
    voice: z
      .object({
        gender: z.enum(["female", "male"]).default("female"),
        rate: z.number().default(1), // browser voice
        pitch: z.number().default(1), // browser voice
        /** Natural-voice speaker id (Sarvam Bulbul), e.g. "kavya", "aditya". Falls back to a default per gender. */
        speaker: z.string().max(60).optional(),
        /** Natural-voice pace, 0.5–2.0. Busy customers speak a little faster. */
        pace: z.number().min(0.5).max(2).default(1),
      })
      .default({ gender: "female", rate: 1, pitch: 1, pace: 1 }),
    facts: z.array(FactSchema),
    questions: z.array(z.string()),
    objections: z.array(ObjectionSchema),
    /** Lines the offline customer uses for common rep behaviours. Claude improvises its own. */
    lines: z.object({
      rushedOpening: z.string(),
      goodOpening: z.string(),
      genericPitch: z.string(),
      unknown: z.string(),
      noTime: z.string().default("Sorry, I really have to go now."),
      fallback: z.string().default("Hmm, okay. What else?"),
    }),
  }),

  outcomes: z.array(OutcomeRuleSchema),
  /** Which outcome the scenario is designed to reward most. */
  bestOutcome: OutcomeTypeSchema,

  provenance: z
    .object({
      sourceId: z.string().optional(),
      basedOnPattern: z.string().optional(),
      fictionalFields: z.array(z.string()).default([]),
      seed: z.boolean().default(false),
    })
    .default({ fictionalFields: [], seed: false }),

  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Scenario = z.infer<typeof ScenarioSchema>;

// ---------- Source recordings / transcripts (kept separate from scenarios) ----------

export const SourceLineSchema = z.object({
  id: z.string(),
  speaker: z.enum(["rep", "customer", "unknown"]),
  t: z.number().nullable(), // seconds, if known
  text: z.string(),
});
export type SourceLine = z.infer<typeof SourceLineSchema>;

export const SourceSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  title: z.string(),
  playbookId: z.string(),
  kind: z.enum(["transcript", "audio"]),
  approvedForTraining: z.boolean(),
  lines: z.array(SourceLineSchema),
  redactionReviewed: z.boolean().default(false),
  extraction: z.any().optional(),
  discrepancies: z.array(z.object({ lineId: z.string(), issue: z.string() })).default([]),
  generatedScenarioIds: z.array(z.string()).default([]),
  createdAt: z.string(),
});
export type Source = z.infer<typeof SourceSchema>;

// ---------- Attempts ----------

export const TurnSchema = z.object({
  id: z.string(), // T1, T2 ...
  speaker: z.enum(["rep", "customer"]),
  text: z.string(),
  /** ms since call start; null when unknown (e.g. typed rehearsal) */
  startMs: z.number().nullable(),
  endMs: z.number().nullable(),
  /** Customer turn cut off by the rep (barge-in). */
  interrupted: z.boolean().default(false),
  /** Speech-recognition confidence 0..1 if the provider gave one. */
  confidence: z.number().nullable().default(null),
});
export type Turn = z.infer<typeof TurnSchema>;

export const CustomerStateSchema = z.object({
  disclosedFactIds: z.array(z.string()),
  raisedObjectionIds: z.array(z.string()),
  resolvedObjectionIds: z.array(z.string()),
  /** Only set when the CUSTOMER agreed. A rep saying "I've booked you" never sets this. */
  agreement: z.object({ type: OutcomeTypeSchema, detail: z.string(), turnId: z.string() }).nullable(),
  pushbacks: z.array(z.object({ turnId: z.string(), reason: z.string() })),
  flagsHit: z.array(z.object({ flagId: z.string(), label: z.string(), turnId: z.string(), quote: z.string() })),
  opening: z.object({ introduced: z.boolean(), company: z.boolean(), inquiry: z.boolean(), permission: z.boolean() }),
  /** For the ledger: which turn disclosed each fact. */
  factTurns: z.record(z.string(), z.string()),
  repQuestions: z.number(),
  customerQuestionIdx: z.number().default(0),
  patience: z.number().default(3),
  ended: z.boolean(),
});
export type CustomerState = z.infer<typeof CustomerStateSchema>;

export const CriterionResultSchema = z.object({
  id: CriterionIdSchema,
  label: z.string(),
  status: z.enum(["assessed", "insufficient_evidence", "not_applicable"]),
  points: z.number().nullable(),
  maxPoints: z.number(),
  rationale: z.string(),
  evidence: z.array(z.string()), // turn ids
  tryInstead: z.string(),
  capped: z.object({ maxPoints: z.number(), reason: z.string() }).optional(),
});
export type CriterionResult = z.infer<typeof CriterionResultSchema>;

export const EvaluationSchema = z.object({
  evaluator: z.enum(["claude", "offline"]),
  model: z.string().optional(),
  rubricId: z.string(),
  rubricVersion: z.number(),
  criteria: z.array(CriterionResultSchema),
  assessedPoints: z.number(),
  assessedMax: z.number(),
  coverageLabel: z.string(),
  didWell: z.object({ text: z.string(), evidence: z.array(z.string()) }),
  practiseNext: z.object({ text: z.string(), evidence: z.array(z.string()) }),
  flags: z.array(z.object({ flagId: z.string(), label: z.string(), turnId: z.string(), note: z.string() })),
  createdAt: z.string(),
});
export type Evaluation = z.infer<typeof EvaluationSchema>;

export const VoiceEvidenceSchema = z.object({
  available: z.boolean(),
  source: z.enum(["browser-speech", "provider", "none"]),
  /** Browser timings are approximate; adequate for pace and turn-taking, not acoustic quality. */
  quality: z.enum(["approximate", "precise", "none"]),
  timedRepTurns: z.number(),
});
export type VoiceEvidence = z.infer<typeof VoiceEvidenceSchema>;

export const AttemptSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  repName: z.string(),
  scenarioId: z.string(),
  scenarioVersion: z.number(),
  playbookVersion: z.number(),
  rubricId: z.string(),
  rubricVersion: z.number(),
  channel: z.enum(["voice", "typed"]),
  customerEngine: z.enum(["claude", "offline"]),
  status: z.enum(["in_call", "ended", "evaluated", "evaluation_failed"]),
  turns: z.array(TurnSchema),
  state: CustomerStateSchema,
  voiceEvidence: VoiceEvidenceSchema,
  repNextStep: z.object({ type: OutcomeTypeSchema, detail: z.string(), rationale: z.string() }).nullable(),
  evaluation: EvaluationSchema.nullable(),
  evaluationError: z.string().nullable(),
  override: z
    .object({
      by: z.string(),
      reason: z.string(),
      criteria: z.record(z.string(), z.number()),
      assessedPoints: z.number(),
      at: z.string(),
    })
    .nullable(),
  engineNotes: z.array(z.string()).default([]),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type Attempt = z.infer<typeof AttemptSchema>;
