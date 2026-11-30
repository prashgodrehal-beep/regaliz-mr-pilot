import type { Attempt } from "@/core/types";
import { repo } from "./store";
import { getRubric } from "@/core/rubric";
import { HttpError } from "./http";
import { plausiblyTimed } from "@/core/evaluator";

export async function loadAttemptCtx(id: string) {
  const attempt = await repo.getAttempt(id);
  if (!attempt) throw new HttpError("Attempt not found", 404);
  const scenario = await repo.getScenario(attempt.scenarioId);
  if (!scenario) throw new HttpError("Scenario for this attempt no longer exists", 410);
  const playbook = await repo.getPlaybook(scenario.playbookId);
  if (!playbook) throw new HttpError("Playbook not found", 404);
  return { attempt, scenario, playbook, rubric: getRubric(attempt.rubricId) };
}

export function computeVoiceEvidence(a: Attempt): Attempt["voiceEvidence"] {
  if (a.channel !== "voice") return { available: false, source: "none", quality: "none", timedRepTurns: 0 };
  const timed = a.turns.filter(plausiblyTimed).length;
  return timed >= 2
    ? { available: true, source: "browser-speech", quality: "approximate", timedRepTurns: timed }
    : { available: false, source: "browser-speech", quality: "none", timedRepTurns: timed };
}
