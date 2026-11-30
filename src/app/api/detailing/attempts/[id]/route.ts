import { loadDetailing } from "@/server/detailing";
import { ok, route, type Params } from "@/server/http";

export const dynamic = "force-dynamic";
export const GET = route(async (_req: Request, { params }: Params<{ id: string }>) => ok(await loadDetailing((await params).id)));
