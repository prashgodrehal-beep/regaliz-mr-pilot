import { repo } from "@/server/store";
import { fail, ok, route, type Params } from "@/server/http";

export const dynamic = "force-dynamic";

/** "Don't score this one": deletes an unscored practice session. POST so it also works from navigator.sendBeacon when the tab closes. */
export const POST = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const r = await repo.discardDetailing((await params).id);
  if (r === "scored") return fail("This attempt has already been scored and is kept.", 409);
  return ok({ discarded: r === "deleted" });
});
