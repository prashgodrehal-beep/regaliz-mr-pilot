import { describe, it, expect } from "vitest";
import { applyRedactions, parseTranscript, suggestRedactions, residualPII, generateVariantsOffline, extractOffline, findDiscrepancies } from "@/core/scenarioGen";
import { SEED_PLAYBOOKS } from "@/core/seeds";

const RAW = `[00:00] Rep: Hello, am I speaking with Mr. Rajesh Khanna? This is Vikas from SunPeak Solar.
[00:04] Customer: Yes, speaking.
[00:08] Customer: The terrace is common, the society decides what goes there.
[00:12] Rep: We guarantee you will save 90% on your bill.
[00:50] Customer: Call me Monday, my number is 98450 12345, or +91 98450-12345, or email rajesh.k@example.com. I stay at Flat 402, Green Park.`;

describe("recording-to-scenario", () => {
  const lines = parseTranscript(RAW);
  it("parses speakers and timestamps", () => {
    expect(lines.map((l) => l.speaker)).toEqual(["rep", "customer", "customer", "rep", "customer"]);
    expect(lines[4].t).toBe(50);
  });
  it("redacts names, Indian phone formats, email and flat address", () => {
    const out = applyRedactions(lines, suggestRedactions(lines)).map((l) => l.text).join(" ");
    console.log(out);
    expect(out).not.toMatch(/Rajesh|Khanna|Vikas|98450|rajesh\.k@|402/);
    expect(residualPII(applyRedactions(lines, suggestRedactions(lines)))).toHaveLength(0);
  });
  it("drafts 3 distinct fictional variants and flags playbook conflicts", () => {
    const pb = SEED_PLAYBOOKS[0];
    const src = { id: "src-t", orgId: "o", title: "T", playbookId: pb.id, kind: "transcript" as const, approvedForTraining: true, lines, redactionReviewed: true, discrepancies: [], generatedScenarioIds: [], createdAt: "" };
    const v = generateVariantsOffline(src, pb, extractOffline(lines));
    expect(v).toHaveLength(3);
    expect(new Set(v.map((x) => x.targetSkill)).size).toBe(3);
    expect(v.every((x) => x.status === "draft" && x.provenance.fictionalFields.length > 0)).toBe(true);
    expect(findDiscrepancies(lines, pb).some((d) => /guarantee/i.test(d.issue))).toBe(true);
  });
});
