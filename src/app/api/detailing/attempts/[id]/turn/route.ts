import { z } from "zod";
import { repo } from "@/server/store";
import { doctorRespond, offlineCoverage } from "@/core/detailing/engine";
import { loadDetailing } from "@/server/detailing";
import { body, fail, ok, route, type Params } from "@/server/http";

const Timing = z.number().nonnegative().max(3_600_000).nullable();
const Prev = z.object({ turnId: z.string(), startMs: Timing, endMs: Timing, interrupted: z.boolean() });

/** Live step tracker (quick rule-based check; the final score uses the full evaluator). */
const progressFor = (brand: Parameters<typeof offlineCoverage>[0]) => (turns: Parameters<typeof offlineCoverage>[1]) =>
  offlineCoverage(brand, turns).map((s) => ({ stepId: s.stepId, status: s.status }));

/** Solo mode: records an MR segment. Doctor mode: the doctor replies. */
export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { attempt, brand, style, situation } = await loadDetailing((await params).id);
  const progress = progressFor(brand);
  if (attempt.status !== "in_progress") return fail("This practice has ended.", 409);
  if (attempt.doctor.ended) return fail("The doctor has ended the call.", 409);
  const b = await body(req, z.object({ text: z.string().trim().min(1).max(4000), startMs: Timing, endMs: Timing, confidence: z.number().min(0).max(1).nullable().default(null), prevDoctor: Prev.optional() }));
  if (attempt.turns.filter((t) => t.speaker === "rep").length >= 80) return fail("Practice length limit reached. Please finish.", 409);
  const timed = attempt.channel === "voice";
  const turns = attempt.turns.map((t) => (b.prevDoctor && t.id === b.prevDoctor.turnId && t.speaker === "customer" ? { ...t, startMs: b.prevDoctor.startMs, endMs: b.prevDoctor.endMs, interrupted: b.prevDoctor.interrupted } : t));
  turns.push({ id: `T${turns.length + 1}`, speaker: "rep", text: b.text, startMs: timed ? b.startMs : null, endMs: timed ? b.endMs : null, interrupted: false, confidence: timed ? b.confidence : null });
  const repTurnId = turns[turns.length - 1].id;
  if (attempt.mode === "solo" || !style) {
    await repo.saveDetailing({ ...attempt, turns });
    return ok({ repTurnId, doctorTurn: null, ended: false, progress: progress(turns) });
  }
  const doctorTurnId = `T${turns.length + 1}`;
  const r = await doctorRespond({ brand, style, situation, turns, state: attempt.doctor, doctorTurnId }, attempt.engine);
  turns.push({ id: doctorTurnId, speaker: "customer", text: r.reply, startMs: null, endMs: null, interrupted: false, confidence: null });
  const saved = await repo.saveDetailing({ ...attempt, turns, doctor: r.state, engineNotes: r.note ? [...attempt.engineNotes, `${doctorTurnId}: ${r.note}`] : attempt.engineNotes });
  return ok({ repTurnId, doctorTurn: saved.turns[saved.turns.length - 1], ended: r.ended, agreed: !!r.state.agreement, note: r.note ?? null, progress: progress(turns) });
});
