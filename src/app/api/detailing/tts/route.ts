import { repo } from "@/server/store";
import { sarvamStream, TTSError } from "@/server/tts";
import { getStyle } from "@/core/detailing/seed";
import { fail } from "@/server/http";

export const dynamic = "force-dynamic";

/** Speaks one doctor turn of a real detailing attempt in that doctor's voice. ?style=<id> without attempt → sample line. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  let text: string, styleId: string | null;
  const attemptId = u.searchParams.get("attempt");
  if (attemptId) {
    const a = await repo.getDetailing(attemptId);
    const t = a?.turns.find((x) => x.id === u.searchParams.get("turn") && x.speaker === "customer");
    if (!a || !t) return fail("Doctor turn not found", 404);
    text = t.text;
    styleId = a.styleId;
  } else {
    styleId = u.searchParams.get("style");
    if (!styleId || !getStyle(styleId)) return fail("Unknown doctor", 404);
    text = "Good morning. Yes, this is how I will sound in your practice call.";
  }
  const v = getStyle(styleId ?? "")?.voice ?? { gender: "male" as const, speaker: undefined, pace: 1 };
  try {
    return await sarvamStream({ text, gender: v.gender, speaker: v.speaker, pace: v.pace, signal: req.signal });
  } catch (e) {
    const err = e as TTSError;
    return fail(err.message, err.status ?? 502);
  }
}
