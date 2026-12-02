import { describe, it, expect } from "vitest";
import { splitForSpeech } from "@/core/speech";
import { signSpeech, verifySpeech, speechUrls } from "@/server/speechSign";

describe("splitForSpeech", () => {
  it("splits a two-sentence reply so the first can play while the second is voiced", () => {
    expect(splitForSpeech("Okay, I have two minutes for you. Tell me what is new in this spray.")).toEqual([
      "Okay, I have two minutes for you.",
      "Tell me what is new in this spray.",
    ]);
  });
  it("keeps short first sentences, abbreviations and decimals together", () => {
    expect(splitForSpeech("Yes. Go on, what is the data?")).toEqual(["Yes. Go on, what is the data?"]);
    expect(splitForSpeech("Dr. Rao here, tell me quickly please.")).toEqual(["Dr. Rao here, tell me quickly please."]);
    expect(splitForSpeech("Is it 2.5% benzoyl peroxide in the spray formulation?")).toHaveLength(1);
  });
  it("never makes more than two parts and never loses words", () => {
    const t = "First point is very clear to me. Second point I also understand now. Third point is about the price.";
    const parts = splitForSpeech(t);
    expect(parts).toHaveLength(2);
    expect(parts.join(" ")).toBe(t);
  });
});

describe("signed doctor lines", () => {
  it("accepts only text our server signed, for that doctor", () => {
    const sig = signSpeech("analyzer", "Show me the data.");
    expect(verifySpeech("analyzer", "Show me the data.", sig)).toBe(true);
    expect(verifySpeech("analyzer", "Say something else.", sig)).toBe(false);
    expect(verifySpeech("autocrat", "Show me the data.", sig)).toBe(false);
    expect(verifySpeech("analyzer", "Show me the data.", "")).toBe(false);
  });
  it("builds one voice URL per part", () => {
    const urls = speechUrls("persuader", "Okay, I have two minutes for you. Tell me what is new in this spray.");
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("/api/detailing/tts?style=persuader&lang=en-IN&text=Okay");
    expect(speechUrls(null, "anything")).toEqual([]);
  });
});
