import { repo } from "@/server/store";
import { PlaybookSchema } from "@/core/types";
import { body, fail, ok, route, type Params } from "@/server/http";

export const GET = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const pb = await repo.getPlaybook((await params).id);
  return pb ? ok(pb) : fail("Playbook not found", 404);
});

export const PUT = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const existing = await repo.getPlaybook(id);
  if (!existing) return fail("Playbook not found", 404);
  const pb = await body(req, PlaybookSchema);
  // Validate manager-entered regexes so a typo can't break live calls.
  for (const c of pb.prohibitedClaims) for (const p of c.patterns) {
    try { new RegExp(p, "i"); } catch { return fail(`Pattern "${p}" in "${c.label}" is not valid.`); }
  }
  return ok(await repo.savePlaybook({ ...pb, id, orgId: existing.orgId }));
});
