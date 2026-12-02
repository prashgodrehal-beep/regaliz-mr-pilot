/**
 * Signs doctor lines so the voice endpoint can speak them without a database read,
 * while refusing any text our server didn't write (nobody can use the proxy to voice arbitrary text).
 */
import crypto from "node:crypto";
import { splitForSpeech } from "@/core/speech";

function key(): Buffer {
  const secret = process.env.VP_SIGNING_SECRET || `${process.env.SARVAM_API_KEY ?? ""}|${process.env.ANTHROPIC_API_KEY ?? ""}|vp-speech`;
  return crypto.createHash("sha256").update(secret).digest();
}

export function signSpeech(styleId: string, text: string, lang = "en-IN"): string {
  return crypto.createHmac("sha256", key()).update(`${styleId}\n${lang}\n${text}`).digest("base64url").slice(0, 32);
}

export function verifySpeech(styleId: string, text: string, sig: string, lang = "en-IN"): boolean {
  const want = Buffer.from(signSpeech(styleId, text, lang));
  const got = Buffer.from(sig || "");
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** Voice URLs for one doctor line, one per part. */
export function speechUrls(styleId: string | null, text: string, lang = "en-IN"): string[] {
  if (!styleId) return [];
  return splitForSpeech(text).map((part) => `/api/detailing/tts?style=${encodeURIComponent(styleId)}&lang=${lang}&text=${encodeURIComponent(part)}&sig=${signSpeech(styleId, part, lang)}`);
}
