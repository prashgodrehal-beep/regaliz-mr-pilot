import { z } from "zod";
import { repo } from "@/server/store";
import { respond } from "@/core/customer";
import { loadAttemptCtx } from "@/server/attempts";
import { body, fail, ok, route, type Params } from "@/server/http";

const Timing = z.number().nonnegative().max(3_600_000).nullable();

export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const { attempt, scenario, playbook } = await loadAttemptCtx(id);
  if (attempt.status !== "in_call") return fail("This call has ended.", 409);
  if (attempt.state.ended) return fail("The customer has ended the call.", 409);
  const b = await body(
    req,
    z.object({
      text: z.string().trim().min(1).max(2000),
      startMs: Timing,
      endMs: Timing,
      confidence: z.number().min(0).max(1).nullable().default(null),
      // Playback timing of the previous customer turn, reported by the browser.
      prevCustomer: z.object({ turnId: z.string(), startMs: Timing, endMs: Timing, interrupted: z.boolean() }).optional(),
    }),
  );
  if (attempt.turns.filter((t) => t.speaker === "rep").length >= 40) return fail("Call length limit reached. Please hang up.", 409);

  const turns = [...attempt.turns];
  if (b.prevCustomer) {
    const t = turns.find((x) => x.id === b.prevCustomer!.turnId && x.speaker === "customer");
    if (t) Object.assign(t, { startMs: b.prevCustomer.startMs, endMs: b.prevCustomer.endMs, interrupted: b.prevCustomer.interrupted });
  }
  const timed = attempt.channel === "voice";
  turns.push({
    id: `T${turns.length + 1}`,
    speaker: "rep",
    text: b.text,
    startMs: timed ? b.startMs : null,
    endMs: timed ? b.endMs : null,
    interrupted: false,
    confidence: timed ? b.confidence : null,
  });
  const customerTurnId = `T${turns.length + 1}`;
  const r = await respond({ scenario, playbook, turns, state: attempt.state, customerTurnId }, attempt.customerEngine);
  turns.push({ id: customerTurnId, speaker: "customer", text: r.reply, startMs: null, endMs: null, interrupted: false, confidence: null });
  const saved = await repo.saveAttempt({
    ...attempt,
    turns,
    state: r.state,
    engineNotes: r.note ? [...attempt.engineNotes, `${customerTurnId}: ${r.note}`] : attempt.engineNotes,
  });
  return ok({
    customerTurn: saved.turns[saved.turns.length - 1],
    repTurnId: turns[turns.length - 2].id,
    ended: r.state.ended,
    engine: r.engine,
    note: r.note ?? null,
    // The rep-facing ledger is intentionally minimal; private facts stay hidden during the call.
    progress: { factsUncovered: r.state.disclosedFactIds.length, agreement: !!r.state.agreement },
  });
});
