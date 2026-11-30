import { repo } from "@/server/store";
import { ok, ORG, route } from "@/server/http";
export const dynamic = "force-dynamic";
export const GET = route(async () => ok(await repo.listPlaybooks(ORG)));
