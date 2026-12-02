import { repo } from "@/server/store";
import { sarvamStream, TTSError } from "@/server/tts";
import { getStyle } from "@/core/detailing/seed";
import { fail } from "@/server/http";
import { verifySpeech } from "@/server/speechSign";
import { LANGUAGES, LanguageSchema } from "@/core/detailing/types";

export const dynamic = "force-dynamic";

/**
 * Speaks a doctor line in that doctor's voice.
 * - ?style&text&sig: a signed line (or part of one) from our own server; no database read, so it starts faster.
 * - ?attempt&turn: older form, looks the line up.
 * - ?style alone: the sample line for the mic check.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  let text: string, styleId: string | null;
  const langParsed = LanguageSchema.safeParse(u.searchParams.get("lang") ?? "en-IN");
  if (!langParsed.success) return fail("Unsupported language", 400);
  let lang: string = langParsed.data;
  const attemptId = u.searchParams.get("attempt");
  const signed = u.searchParams.get("sig");
  if (signed) {
    styleId = u.searchParams.get("style");
    text = u.searchParams.get("text") ?? "";
    if (!styleId || !getStyle(styleId) || !text || text.length > 1000 || !verifySpeech(styleId, text, signed, lang)) return fail("Not a doctor line from this practice", 403);
  } else if (attemptId) {
    const a = await repo.getDetailing(attemptId);
    const t = a?.turns.find((x) => x.id === u.searchParams.get("turn") && x.speaker === "customer");
    if (!a || !t) return fail("Doctor turn not found", 404);
    text = t.text;
    styleId = a.styleId;
    lang = a.language ?? "en-IN";
  } else {
    styleId = u.searchParams.get("style");
    if (!styleId || !getStyle(styleId)) return fail("Unknown doctor", 404);
    text = LANGUAGES[langParsed.data].sample;
  }
  const v = getStyle(styleId ?? "")?.voice ?? { gender: "male" as const, speaker: undefined, pace: 1 };
  try {
    return await sarvamStream({ text, gender: v.gender, speaker: v.speaker, pace: v.pace, signal: req.signal, language: lang });
  } catch (e) {
    const err = e as TTSError;
    return fail(err.message, err.status ?? 502);
  }
}
