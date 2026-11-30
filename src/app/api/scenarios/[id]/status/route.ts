import { z } from "zod";
import { repo } from "@/server/store";
import { body, fail, ok, route, type Params } from "@/server/http";

export const POST = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const { status } = await body(req, z.object({ status: z.enum(["draft", "published", "archived"]) }));
  if (!(await repo.getScenario(id))) return fail("Scenario not found", 404);
  return ok(await repo.setScenarioStatus(id, status));
});
