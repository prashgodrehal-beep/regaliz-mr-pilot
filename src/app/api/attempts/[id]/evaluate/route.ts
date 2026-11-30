import { z } from "zod";
import { repo } from "@/server/store";
import { aiMode } from "@/core/ai";
import { evaluate } from "@/core/evaluator";
import { loadAttemptCtx } from "@/server/attempts";
import { body, fail, ok, route, type Params } from "@/server/http";

export const maxDuration = 90;

/** Runs the evaluator. On failure the attempt is preserved with status evaluation_failed and can be retried. */
export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const ctx = await loadAttemptCtx(id);
  if (ctx.attempt.status === "in_call") return fail("End the call before evaluating.", 409);
  const b = await body(req, z.object({ useOffline: z.boolean().default(false) }));
  const mode = b.useOffline ? "offline" : aiMode();
  if (ctx.attempt.turns.filter((t) => t.speaker === "rep").length === 0) {
    const saved = await repo.saveAttempt({ ...ctx.attempt, status: "evaluation_failed", evaluationError: "The rep did not say anything, so there is nothing to evaluate." });
    return fail(saved.evaluationError!, 422, { attempt: saved });
  }
  try {
    const evaluation = await evaluate(ctx, mode);
    return ok(await repo.saveAttempt({ ...ctx.attempt, evaluation, evaluationError: null, status: "evaluated" }));
  } catch (e: any) {
    const saved = await repo.saveAttempt({ ...ctx.attempt, status: "evaluation_failed", evaluationError: e?.message ?? "Evaluation failed" });
    return fail(`Evaluation failed: ${saved.evaluationError?.replace(/\.$/, "")}. Your call is saved — retry when ready.`, 502, { attempt: saved });
  }
});
