import { z } from "zod";
import { repo } from "@/server/store";
import { OutcomeTypeSchema } from "@/core/types";
import { computeVoiceEvidence, loadAttemptCtx } from "@/server/attempts";
import { body, ok, route, type Params } from "@/server/http";

/** Hang-up + the rep's intended next step and rationale. Safe to call twice. */
export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const { attempt } = await loadAttemptCtx(id);
  const b = await body(
    req,
    z.object({
      repNextStep: z.object({ type: OutcomeTypeSchema, detail: z.string().trim().min(2).max(300), rationale: z.string().trim().min(2).max(600) }).nullable(),
      prevCustomer: z.object({ turnId: z.string(), startMs: z.number().nullable(), endMs: z.number().nullable(), interrupted: z.boolean() }).optional(),
    }),
  );
  const turns = attempt.turns.map((t) =>
    b.prevCustomer && t.id === b.prevCustomer.turnId ? { ...t, startMs: b.prevCustomer.startMs, endMs: b.prevCustomer.endMs, interrupted: b.prevCustomer.interrupted } : t,
  );
  const next = { ...attempt, turns, repNextStep: b.repNextStep ?? attempt.repNextStep, status: attempt.status === "in_call" ? ("ended" as const) : attempt.status, endedAt: attempt.endedAt ?? new Date().toISOString() };
  next.voiceEvidence = computeVoiceEvidence(next);
  return ok(await repo.saveAttempt(next));
});
