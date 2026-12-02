/**
 * Detailing practice (medical representatives).
 *
 * A brand's approved detailing story becomes an ordered flow of steps with key points.
 * Doctors are behavioural styles (Autocrat, Analyzer, Socializer, Persuader) reused across brands:
 * the product facts stay the same; order and emphasis change by style.
 */
import { z } from "zod";
import { TurnSchema } from "../types";

export const KeyPointSchema = z.object({
  id: z.string(),
  text: z.string(), // what the MR must convey (approved meaning)
  mandatory: z.boolean().default(false),
  weight: z.number().positive().default(1),
  /** Regex sources the offline checker uses to recognise the point, including paraphrases. */
  cues: z.array(z.string()).default([]),
  /** If set, these exact words must be said (normalised match). */
  exactWording: z.string().optional(),
});
export type KeyPoint = z.infer<typeof KeyPointSchema>;

export const StepPhaseSchema = z.enum(["opening", "need", "product", "features", "proof", "benefit", "close"]);

export const DetailingStepSchema = z.object({
  id: z.string(),
  label: z.string(),
  phase: StepPhaseSchema,
  /** The approved script lines for this step, shown to the MR. */
  script: z.array(z.string()),
  keyPoints: z.array(KeyPointSchema),
  /** Visual-aid cue for the MR, e.g. "Point to the PMS study". */
  vaCue: z.string().optional(),
});
export type DetailingStep = z.infer<typeof DetailingStepSchema>;

/** A number that must be quoted exactly when the MR mentions its context. */
export const NumberFactSchema = z.object({
  id: z.string(),
  label: z.string(), // "Papules & pustules reduced"
  context: z.string(), // regex source for the context words
  unit: z.enum(["percent", "patients", "weeks", "minutes"]),
  allowed: z.array(z.number()), // values that are correct in this context
});
export type NumberFact = z.infer<typeof NumberFactSchema>;

export const ProhibitedSchema = z.object({
  id: z.string(),
  label: z.string(),
  patterns: z.array(z.string()),
  severity: z.enum(["warning", "critical"]).default("critical"),
});

export const ApprovedAnswerSchema = z.object({
  id: z.string(),
  question: z.string(), // the kind of doctor question
  answer: z.string(), // the approved answer, from the script
});

export const DetailingBrandSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  version: z.number().int().positive(),
  status: z.enum(["draft", "published"]),
  company: z.string(),
  brand: z.string(),
  indication: z.string(),
  composition: z.string(),
  therapyArea: z.string(),
  visualAid: z.object({ image: z.string(), caption: z.string() }).optional(),
  /** Ideal length of a solo run-through. */
  timeSlotSeconds: z.object({ min: z.number(), max: z.number() }),
  steps: z.array(DetailingStepSchema).min(2),
  numbers: z.array(NumberFactSchema).default([]),
  prohibited: z.array(ProhibitedSchema).default([]),
  approvedAnswers: z.array(ApprovedAnswerSchema).default([]),
  source: z.string(), // where the script came from
  updatedAt: z.string(),
});
export type DetailingBrand = z.infer<typeof DetailingBrandSchema>;

export const StyleIdSchema = z.enum(["autocrat", "analyzer", "socializer", "persuader"]);
export type StyleId = z.infer<typeof StyleIdSchema>;
export const SituationIdSchema = z.enum(["none", "busy", "price", "competitor"]);
export type SituationId = z.infer<typeof SituationIdSchema>;

export interface DoctorStyle {
  id: StyleId;
  name: string; // "Autocrat"
  doctor: string; // fictional doctor name
  tagline: string; // "Come to the point."
  assertive: "high" | "low";
  focus: "task" | "people";
  spot: string[]; // how to spot
  mrShould: string[]; // what the MR should do
  avoid: string[];
  bestOpen: string;
  bestAsk: string;
  /** The style's open / proof / ask / close from the guide's comparison table. */
  plan: { open: string; proof: string; ask: string; close: string };
  /** Doctor's lines (from the guide) the simulated doctor draws on. */
  phrases: string[];
  openingLine: string;
  voice: { gender: "female" | "male"; speaker: string; pace: number; rate: number; pitch: number };
  /** What makes this doctor agree, and how he agrees. */
  satisfiedBy: string;
  agreeLine: string;
  notYetLine: string;
}

export interface Situation {
  id: SituationId;
  name: string;
  description: string;
  doctorLine: string | null;
  mrShould: string;
}

export const DoctorStateSchema = z.object({
  /** Style needs met so far (offline tracking; Claude reports the same). */
  needsMet: z.array(z.string()),
  questionsAsked: z.array(z.string()),
  situationRaised: z.boolean(),
  situationHandled: z.boolean(),
  agreement: z.object({ kind: z.enum(["trial", "samples", "consider"]), turnId: z.string(), words: z.string() }).nullable(),
  pushbacks: z.array(z.object({ turnId: z.string(), reason: z.string() })),
  ended: z.boolean(),
});
export type DoctorState = z.infer<typeof DoctorStateSchema>;

export const DetailingCriterionIdSchema = z.enum(["coverage", "structure", "fidelity", "style", "delivery"]);
export type DetailingCriterionId = z.infer<typeof DetailingCriterionIdSchema>;

export const StepResultSchema = z.object({
  stepId: z.string(),
  label: z.string(),
  status: z.enum(["covered", "partial", "missed"]),
  keyPoints: z.array(
    z.object({ id: z.string(), text: z.string(), status: z.enum(["covered", "partial", "missed"]), turnId: z.string().nullable(), note: z.string() }),
  ),
  firstTurnId: z.string().nullable(),
});
export type StepResult = z.infer<typeof StepResultSchema>;

export const DetailingEvaluationSchema = z.object({
  evaluator: z.enum(["claude", "offline"]),
  model: z.string().optional(),
  criteria: z.array(
    z.object({
      id: DetailingCriterionIdSchema,
      label: z.string(),
      status: z.enum(["assessed", "insufficient_evidence", "not_applicable"]),
      points: z.number().nullable(),
      maxPoints: z.number(),
      rationale: z.string(),
      evidence: z.array(z.string()),
      tryInstead: z.string(),
    }),
  ),
  steps: z.array(StepResultSchema),
  outOfOrder: z.array(z.string()), // step ids delivered out of order
  flags: z.array(z.object({ kind: z.enum(["prohibited", "misquote", "unverified"]), label: z.string(), turnId: z.string(), quote: z.string(), critical: z.boolean() })),
  styleChecks: z.array(z.object({ id: z.string(), label: z.string(), met: z.boolean(), turnId: z.string().nullable() })),
  delivery: z.object({
    talkSeconds: z.number().nullable(),
    wordsPerMinute: z.number().nullable(),
    longPauses: z.number().nullable(),
    fillersPer100: z.number().nullable(),
    words: z.number(),
  }),
  compliancePassed: z.boolean(),
  readyToSubmit: z.boolean(),
  assessedPoints: z.number(),
  assessedMax: z.number(),
  coverageLabel: z.string(),
  didWell: z.string(),
  practiseNext: z.string(),
  createdAt: z.string(),
});
export type DetailingEvaluation = z.infer<typeof DetailingEvaluationSchema>;

/** Practice languages. English is fully supported; the others are a preview that needs the AI doctor (Claude) online. */
export const LANGUAGES = {
  "en-IN": { name: "English", sample: "Good morning. Yes, this is how I will sound in your practice call." },
  "hi-IN": { name: "Hindi", sample: "नमस्ते। आपकी प्रैक्टिस कॉल में मेरी आवाज़ ऐसी होगी।" },
  "kn-IN": { name: "Kannada", sample: "ನಮಸ್ಕಾರ. ನಿಮ್ಮ ಅಭ್ಯಾಸ ಕರೆಯಲ್ಲಿ ನನ್ನ ಧ್ವನಿ ಹೀಗಿರುತ್ತದೆ." },
  "ta-IN": { name: "Tamil", sample: "வணக்கம். உங்கள் பயிற்சி அழைப்பில் என் குரல் இப்படித்தான் இருக்கும்." },
  "te-IN": { name: "Telugu", sample: "నమస్కారం. మీ ప్రాక్టీస్ కాల్‌లో నా గొంతు ఇలా ఉంటుంది." },
  "ml-IN": { name: "Malayalam", sample: "നമസ്കാരം. നിങ്ങളുടെ പരിശീലന കോളിൽ എന്റെ ശബ്ദം ഇങ്ങനെയായിരിക്കും." },
} as const;
export const LanguageSchema = z.enum(["en-IN", "hi-IN", "kn-IN", "ta-IN", "te-IN", "ml-IN"]);
export type Language = z.infer<typeof LanguageSchema>;

export const DetailingAttemptSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  repName: z.string(),
  brandId: z.string(),
  brandVersion: z.number(),
  mode: z.enum(["solo", "doctor"]),
  styleId: StyleIdSchema.nullable(),
  situationId: SituationIdSchema,
  channel: z.enum(["voice", "typed"]),
  engine: z.enum(["claude", "offline"]),
  status: z.enum(["in_progress", "ended", "evaluated", "evaluation_failed"]),
  turns: z.array(TurnSchema),
  /** Older attempts keep their score but drop their transcript (only the latest 2 per brand keep it). */
  transcriptKept: z.boolean().default(true),
  doctor: DoctorStateSchema,
  /** Language of the practice (listening, doctor's speech and voice). */
  language: LanguageSchema.default("en-IN"),
  /** The doctor's state before their latest reply, so a reply the MR talked over can be taken back. */
  doctorUndo: z.object({ turnId: z.string(), state: DoctorStateSchema }).nullable().default(null),
  evaluation: DetailingEvaluationSchema.nullable(),
  evaluationError: z.string().nullable(),
  engineNotes: z.array(z.string()).default([]),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type DetailingAttempt = z.infer<typeof DetailingAttemptSchema>;

export const READY_THRESHOLD = 75;
