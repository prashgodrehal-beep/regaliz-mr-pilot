import { speechUrls } from "@/server/speechSign";
import { z } from "zod";
import { repo } from "@/server/store";
import { doctorRespond, offlineCoverage } from "@/core/detailing/engine";
import { applyPrevDoctor, loadDetailing } from "@/server/detailing";
import { body, fail, ok, route, type Params } from "@/server/http";

const Timing = z.number().nonnegative().max(3_600_000).nullable();
const Prev = z.object({ turnId: z.string(), startMs: Timing, endMs: Timing, interrupted: z.boolean(), unsaid: z.boolean().optional() });

/** Live step tracker (quick rule-based check; the final score uses the full evaluator). */
const progressFor = (brand: Parameters<typeof offlineCoverage>[0]) => (turns: Parameters<typeof offlineCoverage>[1]) =>
  offlineCoverage(brand, turns).map((s) => ({ stepId: s.stepId, status: s.status }));

/** Solo mode: records an MR segment. Doctor mode: the doctor replies. */
export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const tIn = performance.now();
  const { attempt, brand, style, situation } = await loadDetailing((await params).id);
  const progress = progressFor(brand);
  if (attempt.status !== "in_progress") return fail("This practice has ended.", 409);
  if (attempt.doctor.ended) return fail("The doctor has ended the call.", 409);
  const b = await body(req, z.object({ text: z.string().trim().min(1).max(4000), startMs: Timing, endMs: Timing, confidence: z.number().min(0).max(1).nullable().default(null), prevDoctor: Prev.optional() }));
  if (attempt.turns.filter((t) => t.speaker === "rep").length >= 80) return fail("Practice length limit reached. Please finish.", 409);
  const timed = attempt.channel === "voice";
  const applied = applyPrevDoctor(attempt, b.prevDoctor);
  const turns = [...applied.turns];
  const doctorBefore = applied.doctor;
  turns.push({ id: `T${turns.length + 1}`, speaker: "rep", text: b.text, startMs: timed ? b.startMs : null, endMs: timed ? b.endMs : null, interrupted: false, confidence: timed ? b.confidence : null });
  const repTurnId = turns[turns.length - 1].id;
  if (attempt.mode === "solo" || !style) {
    await repo.saveDetailing({ ...attempt, turns, doctor: doctorBefore, doctorUndo: null });
    return ok({ repTurnId, doctorTurn: null, ended: false, progress: progress(turns) });
  }
  const doctorTurnId = `T${turns.length + 1}`;
  const tAi = performance.now();
  // Test-only: simulate a slow AI reply (used by scripts/e2e-overlap.mjs). Never set in production.
  const testDelay = Number(process.env.VP_TEST_REPLY_DELAY_MS || 0);
  if (testDelay > 0) await new Promise((r) => setTimeout(r, Math.min(testDelay, 10000)));
  const r = await doctorRespond({ brand, style, situation, turns, state: doctorBefore, doctorTurnId, language: attempt.language }, attempt.engine);
  turns.push({ id: doctorTurnId, speaker: "customer", text: r.reply, startMs: null, endMs: null, interrupted: false, confidence: null });
  const aiMs = Math.round(performance.now() - tAi);
  const saved = await repo.saveDetailing({ ...attempt, turns, doctor: r.state, doctorUndo: { turnId: doctorTurnId, state: doctorBefore }, engineNotes: r.note ? [...attempt.engineNotes, `${doctorTurnId}: ${r.note}`] : attempt.engineNotes });
  const doctorTurn = saved.turns[saved.turns.length - 1];
  return ok({
    repTurnId, doctorTurn, ended: r.ended, agreed: !!r.state.agreement, note: r.note ?? null, progress: progress(turns),
    speech: speechUrls(attempt.styleId, doctorTurn.text, attempt.language ?? "en-IN"),
    timing: { aiMs, serverMs: Math.round(performance.now() - tIn) },
  });
});
