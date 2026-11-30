import { aiMode, MODELS } from "@/core/ai";
import { TTS } from "@/server/tts";
import { ok } from "@/server/http";
import { pilotConfig } from "@/server/pilot";
import { storeKind } from "@/server/store";

export const dynamic = "force-dynamic";
export async function GET() {
  const mode = aiMode();
  return ok({
    mode,
    models: mode === "claude" ? MODELS : null,
    voice: TTS.enabled() ? "sarvam" : "browser",
    voiceModel: TTS.enabled() ? TTS.model() : null,
    pilot: pilotConfig().enabled ? pilotConfig().name : null,
    store: storeKind(),
  });
}
