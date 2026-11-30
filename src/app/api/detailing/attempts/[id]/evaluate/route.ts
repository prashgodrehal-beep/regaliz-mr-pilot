import { z } from "zod";
import { repo } from "@/server/store";
import { aiMode } from "@/core/ai";
import { evaluateDetailing } from "@/core/detailing/engine";
import { loadDetailing } from "@/server/detailing";
import { body, fail, ok, route, type Params } from "@/server/http";

export const maxDuration = 90;

export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { attempt, brand } = await loadDetailing((await params).id);
  if (attempt.status === "in_progress") return fail("Finish the practice before scoring.", 409);
  if (!attempt.turns.some((t) => t.speaker === "rep")) return fail("Nothing was said, so there is nothing to score. Try again.", 422);
  const b = await body(req, z.object({ useOffline: z.boolean().default(false) }).default({}));
  try {
    const evaluation = await evaluateDetailing(attempt, brand, b.useOffline ? "offline" : aiMode());
    return ok(await repo.saveDetailing({ ...attempt, evaluation, evaluationError: null, status: "evaluated" }));
  } catch (e: any) {
    const saved = await repo.saveDetailing({ ...attempt, status: "evaluation_failed", evaluationError: e?.message ?? "Evaluation failed" });
    return fail(`Scoring failed: ${saved.evaluationError}. Your practice is saved; retry or use the rule-based scorer.`, 502, { attempt: saved });
  }
});
