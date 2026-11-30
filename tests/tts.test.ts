import { describe, it, expect, afterEach, vi } from "vitest";
import { sarvamStream, speakable, TTS } from "@/server/tts";

describe("Sarvam voice proxy", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.SARVAM_API_KEY; });

  it("cleans text for speech", () => {
    expect(speakable("**Okay** [sighs] so — ninety-two lakh?")).toBe("Okay so — ninety-two lakh?");
  });

  it("sends the documented request shape with the key in a header", async () => {
    process.env.SARVAM_API_KEY = "sk_test";
    let req: any;
    vi.stubGlobal("fetch", async (url: string, init: any) => {
      req = { url, init };
      return new Response(new Uint8Array([0xff, 0xf3, 1, 2]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    });
    const res = await sarvamStream({ text: "Hello?", gender: "female", speaker: "kavya", pace: 1.15 });
    expect(req.url).toBe("https://api.sarvam.ai/text-to-speech/stream");
    expect(req.init.headers["api-subscription-key"]).toBe("sk_test");
    expect(JSON.parse(req.init.body)).toMatchObject({ text: "Hello?", target_language_code: "en-IN", speaker: "kavya", model: "bulbul:v3", pace: 1.15, output_audio_codec: "mp3" });
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await res.arrayBuffer()).length).toBe(4);
  });

  it("uses a default speaker per gender and clamps pace", async () => {
    process.env.SARVAM_API_KEY = "sk_test";
    let body: any;
    vi.stubGlobal("fetch", async (_u: string, init: any) => { body = JSON.parse(init.body); return new Response(new Uint8Array([1]), { status: 200 }); });
    await sarvamStream({ text: "Hi", gender: "male", pace: 5 });
    expect(body.speaker).toBe(TTS.defaultSpeaker("male"));
    expect(body.pace).toBe(2);
  });

  it("explains a rejected key and refuses to run without one", async () => {
    await expect(sarvamStream({ text: "Hi", gender: "female" })).rejects.toThrow(/SARVAM_API_KEY missing/);
    process.env.SARVAM_API_KEY = "bad";
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }));
    await expect(sarvamStream({ text: "Hi", gender: "female" })).rejects.toThrow(/rejected the API key/);
  });
});
