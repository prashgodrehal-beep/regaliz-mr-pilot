import { z } from "zod";
import { repo } from "@/server/store";
import { loadAttemptCtx } from "@/server/attempts";
import { body, fail, ok, route, type Params } from "@/server/http";

/** Manager override: original evaluation is kept untouched; override stored alongside with reason. */
export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const { attempt } = await loadAttemptCtx(id);
  if (!attempt.evaluation) return fail("Nothing to override yet.", 409);
  const b = await body(req, z.object({ by: z.string().min(1).max(60), reason: z.string().trim().min(10, "Give a reason of at least 10 characters").max(1000), criteria: z.record(z.string(), z.number()) }));
  const merged: Record<string, number> = {};
  for (const c of attempt.evaluation.criteria) {
    if (c.status !== "assessed") continue;
    const v = b.criteria[c.id] ?? c.points!;
    if (v < 0 || v > c.maxPoints) return fail(`${c.label}: score must be between 0 and ${c.maxPoints}.`);
    merged[c.id] = v;
  }
  for (const k of Object.keys(b.criteria)) if (!(k in merged)) return fail(`"${k}" was not assessed and can't be overridden.`);
  const assessedPoints = Object.values(merged).reduce((a, n) => a + n, 0);
  return ok(await repo.saveAttempt({ ...attempt, override: { by: b.by, reason: b.reason, criteria: merged, assessedPoints, at: new Date().toISOString() } }));
});
