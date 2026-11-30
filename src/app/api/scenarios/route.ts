import { repo } from "@/server/store";
import { ok, ORG, route } from "@/server/http";
export const dynamic = "force-dynamic";
export const GET = route(async (req: Request) => {
  const status = new URL(req.url).searchParams.get("status") as any;
  return ok(await repo.listScenarios(ORG, status || undefined));
});
