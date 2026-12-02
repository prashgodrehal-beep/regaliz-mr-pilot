import { z } from "zod";
import { repo } from "@/server/store";
import { applyPrevDoctor, loadDetailing } from "@/server/detailing";
import { body, ok, route, type Params } from "@/server/http";

export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { attempt } = await loadDetailing((await params).id);
  const b = await body(req, z.object({ prevDoctor: z.object({ turnId: z.string(), startMs: z.number().nullable(), endMs: z.number().nullable(), interrupted: z.boolean(), unsaid: z.boolean().optional() }).optional() }).default({}));
  const { turns, doctor } = applyPrevDoctor(attempt, b.prevDoctor);
  return ok(await repo.saveDetailing({ ...attempt, turns, doctor, doctorUndo: null, status: attempt.status === "in_progress" ? "ended" : attempt.status, endedAt: attempt.endedAt ?? new Date().toISOString() }));
});
