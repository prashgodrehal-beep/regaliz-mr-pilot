import { repo } from "@/server/store";
import { aiMode } from "@/core/ai";
import { extractOffline, findDiscrepancies, generateVariantsOffline, generateWithClaude, residualPII } from "@/core/scenarioGen";
import { fail, ok, route, type Params } from "@/server/http";

export const maxDuration = 120;

export const POST = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const s = await repo.getSource(id);
  if (!s) return fail("Source not found", 404);
  if (!s.redactionReviewed) return fail("Review and confirm redaction before generating scenarios.", 409);
  const leftover = residualPII(s.lines);
  if (leftover.length) return fail(`Contact details still present (${leftover.map((l) => `${l.kind} in ${l.lineId}`).join(", ")}). Redact them first.`, 409);
  if (!s.lines.some((l) => l.speaker === "rep") || !s.lines.some((l) => l.speaker === "customer"))
    return fail("Label at least one Rep line and one Customer line before generating.", 409);
  const pb = await repo.getPlaybook(s.playbookId);
  if (!pb) return fail("Playbook not found", 404);

  let result;
  const notes: string[] = [];
  if (aiMode() === "claude") {
    try {
      result = await generateWithClaude(s, pb);
      notes.push(...result.notes);
    } catch (e: any) {
      notes.push(`Claude generation failed (${e?.message}); drafted rule-based variants instead.`);
    }
  }
  if (!result) {
    const extraction = extractOffline(s.lines);
    result = { extraction, discrepancies: findDiscrepancies(s.lines, pb), variants: generateVariantsOffline(s, pb, extraction), notes };
  }
  await repo.insertScenarios(result.variants);
  const saved = await repo.saveSource({
    ...s,
    extraction: result.extraction,
    discrepancies: result.discrepancies,
    generatedScenarioIds: result.variants.map((v) => v.id),
  });
  return ok({ source: saved, scenarios: result.variants, notes, engine: aiMode() });
});
