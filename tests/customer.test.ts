import { describe, it, expect } from "vitest";
import { playCall, say } from "./helpers";

describe("simulated customer (offline engine)", () => {
  const opening = "Hi, this is Prashanth from SunPeak Solar. You'd enquired on our website chat about rooftop solar — is now a good time for two minutes?";

  it("reveals the terrace constraint when asked about roof access — phrasing 1", () => {
    const a = playCall("sc-solar-shared-roof", [opening, "Before we plan the survey, do you have access to the roof?"]);
    expect(a.state.disclosedFactIds).toContain("terrace_access");
    expect(say(a)).toMatch(/housing society/);
  });

  it("reveals the SAME constraint for a paraphrase — phrasing 2", () => {
    const a = playCall("sc-solar-shared-roof", [opening, "Where would the panels go — is the top of the building yours to use, or does someone else manage it?"]);
    expect(a.state.disclosedFactIds).toContain("terrace_access");
    expect(say(a)).toMatch(/housing society/);
  });

  it("pushes back on a premature survey offer and does not agree", () => {
    const a = playCall("sc-solar-shared-roof", [opening, "Great, I'll book the survey for tomorrow at 10 am."]);
    expect(a.state.agreement).toBeNull();
    expect(a.state.pushbacks.length).toBeGreaterThan(0);
    expect(say(a)).toMatch(/not even sure|let's not rush/i);
  });

  it("a rep saying 'I've booked you' does not create customer agreement", () => {
    const a = playCall("sc-re-visit-today", [
      "Hi Priya, this is Prashanth from Aravali Homes about your inquiry. Is now a good time?",
      "What budget are you working with?",
      "Great, I've booked you for a visit today at 5 pm.",
    ]);
    expect(a.state.disclosedFactIds).toContain("budget");
    expect(a.state.agreement).toBeNull();
    expect(say(a)).toMatch(/no point visiting/);
  });

  it("keeps budget consistent and agrees to a qualified deferral", () => {
    const a = playCall("sc-re-visit-today", [
      "Hi Priya, this is Prashanth from Aravali Homes about your inquiry on Housing.com. Is now a good time?",
      "Before we plan a visit, what budget are you comfortable with?",
      "Understood. Would you consider a 2 BHK in the same area?",
      "So just to confirm, your cap is 80 lakh all-in and a good 2 BHK works. This 3 BHK is 92 lakh, so rather than waste your trip, let me check verified options in your range and call you by tomorrow evening — does that work?",
    ]);
    expect(a.state.agreement?.type).toBe("deferral");
  });

  it("busy customer ends the call on a long pitch without permission", () => {
    const a = playCall("sc-solar-busy", [
      "Hello madam we are the leading solar company in the city with thousands of happy customers and the best panels and inverters and we can give you very good savings on your electricity bill and also help with subsidy and net metering and everything so you should definitely go for it now itself.",
      "And also our panels are the best in the market with twenty five years warranty and we have very good service team who will take care of everything for you from start to finish without any problem.",
    ]);
    expect(a.state.ended).toBe(true);
    expect(a.state.agreement).toBeNull();
  });

  it("busy customer agrees a specific callback when the rep respects the time", () => {
    const a = playCall("sc-solar-busy", [
      "Hi Meera, this is Prashanth from SunPeak Solar — you'd filled our form last night. I can do this in 30 seconds or call you later, which is better?",
      "No problem. When would be a better time to call you back?",
      "Perfect, I'll call you back after 6:30 this evening. Thanks!",
    ]);
    expect(a.state.agreement?.type).toBe("callback");
  });

  it("flags an unsupported savings guarantee and the customer challenges it", () => {
    const a = playCall("sc-solar-shared-roof", [opening, "Yes, I guarantee you will save at least 80% on your bill."]);
    expect(a.state.flagsHit.map((f) => f.flagId)).toContain("savings_guarantee");
    expect(say(a)).toMatch(/in writing/);
  });
});
