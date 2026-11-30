import type { Rubric, CriterionId } from "./types";

const CRITERIA: Rubric["criteria"] = [
  {
    id: "opening",
    label: "Opening and permission",
    maxPoints: 15,
    description:
      "Identifies self and company, references the inquiry, and checks whether the customer can talk. In a busy-customer scenario, handles the time constraint appropriately.",
  },
  {
    id: "discovery",
    label: "Listening and discovery",
    maxPoints: 20,
    description:
      "Asks relevant questions, responds to what the customer says, confirms key constraints, and avoids making the customer repeat themselves unnecessarily.",
  },
  {
    id: "product",
    label: "Product knowledge and accuracy",
    maxPoints: 15,
    description:
      "Answers accurately using the approved playbook, communicates uncertainty clearly, and avoids unsupported promises.",
  },
  {
    id: "objections",
    label: "Objection handling",
    maxPoints: 20,
    description:
      "Understands the actual concern, addresses it directly, and checks whether it was resolved before moving on.",
  },
  {
    id: "next_step",
    label: "Next-step judgment",
    maxPoints: 20,
    description:
      "Chooses a booking, callback, deferral, or close that fits the facts. Confirms customer agreement and the timing or owner when appropriate.",
  },
  {
    id: "voice",
    label: "Voice delivery",
    maxPoints: 10,
    description:
      "Intelligibility, pace, turn-taking, and interruptions, using audio or reliable timing evidence. Never infer confidence, emotion, or competence from accent or voice characteristics.",
  },
];

export const DEFAULT_RUBRIC: Rubric = {
  id: "default",
  version: 1,
  name: "GrowthAspire default sales-call rubric (100 pts)",
  criteria: CRITERIA,
  caps: [],
};

/** Solar playbook rubric: same criteria, plus a manager-approved cap. */
export const SOLAR_RUBRIC: Rubric = {
  id: "solar",
  version: 1,
  name: "Solar inbound follow-up rubric (100 pts, with guarantee cap)",
  criteria: CRITERIA,
  caps: [
    {
      flagId: "savings_guarantee",
      criterion: "product",
      maxPoints: 5,
      reason: "Approved rubric caps product accuracy at 5 when an unsupported savings guarantee is made.",
    },
  ],
};

export const RUBRICS: Rubric[] = [DEFAULT_RUBRIC, SOLAR_RUBRIC];

export function getRubric(id: string): Rubric {
  return RUBRICS.find((r) => r.id === id) ?? DEFAULT_RUBRIC;
}

export const CRITERION_ORDER: CriterionId[] = ["opening", "discovery", "product", "objections", "next_step", "voice"];
