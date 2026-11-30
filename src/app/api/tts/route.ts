import { repo } from "@/server/store";
import { sarvamStream, TTSError } from "@/server/tts";
import { fail } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/tts?attempt=…&turn=… — speaks one customer turn of a real attempt (not an open TTS proxy). */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const attempt = await repo.getAttempt(u.searchParams.get("attempt") ?? "");
  if (!attempt) return fail("Attempt not found", 404);
  const turn = attempt.turns.find((t) => t.id === u.searchParams.get("turn") && t.speaker === "customer");
  if (!turn) return fail("Customer turn not found", 404);
  const scenario = await repo.getScenario(attempt.scenarioId);
  if (!scenario) return fail("Scenario not found", 404);
  const v = scenario.customer.voice;
  try {
    return await sarvamStream({ text: turn.text, gender: v.gender, speaker: v.speaker, pace: v.pace, signal: req.signal });
  } catch (e) {
    const err = e as TTSError;
    return fail(err.message, err.status ?? 502);
  }
}
