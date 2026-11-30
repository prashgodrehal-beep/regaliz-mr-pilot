import { loadAttemptCtx } from "@/server/attempts";
import { ok, route, type Params } from "@/server/http";

export const dynamic = "force-dynamic";
export const GET = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const { attempt, scenario, playbook, rubric } = await loadAttemptCtx((await params).id);
  return ok({ attempt, scenario, playbook, rubric });
});
