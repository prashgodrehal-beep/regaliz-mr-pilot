/**
 * Natural customer voice via Sarvam Bulbul (server-only).
 * The browser never sees the key; it requests audio for a specific customer turn,
 * and we stream Sarvam's MP3 straight through as it is generated.
 */
export const TTS = {
  enabled: () => !!process.env.SARVAM_API_KEY && process.env.VP_VOICE !== "browser",
  baseUrl: () => process.env.SARVAM_BASE_URL || "https://api.sarvam.ai",
  model: () => process.env.SARVAM_TTS_MODEL || "bulbul:v3",
  language: () => process.env.SARVAM_TTS_LANGUAGE || "en-IN",
  defaultSpeaker: (gender: "female" | "male") =>
    gender === "male" ? process.env.SARVAM_DEFAULT_MALE || "shubh" : process.env.SARVAM_DEFAULT_FEMALE || "ishita",
};

export class TTSError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Clean text for speech: no markdown, brackets or stage directions. */
export function speakable(text: string): string {
  return text
    .replace(/\*+|_+|`+|#+/g, "")
    .replace(/\[[^\]]*\]|\([^)]*(sigh|pause|laugh|beat)[^)]*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
}

export async function sarvamStream(opts: {
  text: string;
  gender: "female" | "male";
  speaker?: string;
  pace?: number;
  signal?: AbortSignal;
  language?: string;
}): Promise<Response> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new TTSError("Natural voice is not configured (SARVAM_API_KEY missing).", 503);
  const text = speakable(opts.text);
  if (!text) throw new TTSError("Nothing to say.", 400);
  const ctrl = new AbortController();
  let timer = setTimeout(() => ctrl.abort(), 15000);
  opts.signal?.addEventListener("abort", () => ctrl.abort());
  let res: Response;
  try {
    res = await fetch(`${TTS.baseUrl()}/text-to-speech/stream`, {
      method: "POST",
      headers: { "api-subscription-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        target_language_code: opts.language || TTS.language(),
        speaker: opts.speaker || TTS.defaultSpeaker(opts.gender),
        model: TTS.model(),
        pace: Math.min(2, Math.max(0.5, opts.pace ?? 1)),
        output_audio_codec: "mp3",
        enable_preprocessing: true, // reads "₹92 lakh" and dates naturally
      }),
      signal: ctrl.signal,
    });
  } catch (e: any) {
    clearTimeout(timer);
    throw new TTSError(e?.name === "AbortError" ? "Sarvam took too long to respond." : `Could not reach Sarvam: ${e?.message}`, 502);
  }
  if (!res.ok || !res.body) {
    clearTimeout(timer);
    let detail = "";
    try { detail = JSON.stringify(await res.json()).slice(0, 200); } catch {}
    const msg =
      res.status === 401 || res.status === 403
        ? "Sarvam rejected the API key. Check SARVAM_API_KEY."
        : res.status === 429
          ? "Sarvam rate limit or credits exhausted."
          : res.status === 422
            ? `Sarvam rejected the request (speaker or model may be invalid). ${detail}`
            : `Sarvam error ${res.status}. ${detail}`;
    throw new TTSError(msg, 502);
  }
  // Sarvam has started answering: the 15 s limit was for the first response only.
  // From here, give up only if the audio stalls for 10 s (long doctor lines are fine).
  clearTimeout(timer);
  const IDLE_MS = 10000;
  const reader = res.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        timer = setTimeout(() => ctrl.abort(), IDLE_MS);
        const { done, value } = await reader.read();
        clearTimeout(timer);
        if (done) {
          clearTimeout(timer);
          controller.close();
        } else controller.enqueue(value);
      } catch (e) {
        clearTimeout(timer);
        controller.error(e);
      }
    },
    cancel() {
      clearTimeout(timer);
      ctrl.abort();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": res.headers.get("content-type") || "audio/mpeg", "Cache-Control": "no-store" },
  });
}
