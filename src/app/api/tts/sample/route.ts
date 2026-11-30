import { repo } from "@/server/store";
import { sarvamStream, TTSError } from "@/server/tts";
import { fail } from "@/server/http";

export const dynamic = "force-dynamic";

/** Fixed test line for "Play test sound", in the scenario customer's voice. */
export async function GET(req: Request) {
  const scenario = await repo.getScenario(new URL(req.url).searchParams.get("scenario") ?? "");
  const v = scenario?.customer.voice ?? { gender: "female" as const, speaker: undefined, pace: 1 };
  try {
    return await sarvamStream({ text: "Hello? Yes, this is how I will sound on the call.", gender: v.gender, speaker: v.speaker, pace: v.pace, signal: req.signal });
  } catch (e) {
    const err = e as TTSError;
    return fail(err.message, err.status ?? 502);
  }
}
