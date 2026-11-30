import { repo } from "@/server/store";
import { ScenarioSchema } from "@/core/types";
import { body, fail, ok, route, type Params } from "@/server/http";

export const dynamic = "force-dynamic";
export const GET = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const s = await repo.getScenario((await params).id);
  return s ? ok(s) : fail("Scenario not found", 404);
});

export const PUT = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const existing = await repo.getScenario(id);
  if (!existing) return fail("Scenario not found", 404);
  const s = await body(req, ScenarioSchema);
  const regexes = [
    ...s.customer.facts.flatMap((f) => f.triggers),
    ...s.customer.objections.flatMap((o) => [...o.addressedBy, ...o.topicTriggers]),
    ...s.outcomes.flatMap((o) => o.proposalPatterns),
  ];
  for (const p of regexes) { try { new RegExp(p, "i"); } catch { return fail(`Pattern "${p}" is not a valid pattern.`); } }
  const ids = new Set(s.customer.facts.map((f) => f.id));
  for (const o of s.outcomes) for (const f of [...o.requiresFacts, ...o.blockedByFacts]) if (!ids.has(f)) return fail(`Outcome "${o.type}" refers to unknown fact "${f}".`);
  return ok(await repo.updateScenario({ ...s, id, orgId: existing.orgId, status: existing.status, provenance: { ...s.provenance, seed: existing.provenance.seed } }));
});
