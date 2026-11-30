import { DETAILING_BRANDS } from "@/core/detailing/seed";
import { repo } from "@/server/store";
import { ok, ORG, route } from "@/server/http";

export const dynamic = "force-dynamic";

/** Brands with the rep's best score and readiness. */
export const GET = route(async (req: Request) => {
  const rep = new URL(req.url).searchParams.get("rep") ?? "";
  const mine = (await repo.listDetailing(ORG, { repName: rep })).filter((a) => a.evaluation);
  return ok(
    DETAILING_BRANDS.filter((b) => b.status === "published").map((b) => {
      const scored = mine.filter((a) => a.brandId === b.id);
      const pct = (a: (typeof scored)[number]) => Math.round((100 * a.evaluation!.assessedPoints) / Math.max(1, a.evaluation!.assessedMax));
      return {
        id: b.id, brand: b.brand, company: b.company, indication: b.indication, composition: b.composition, visualAid: b.visualAid,
        attempts: scored.length,
        best: scored.length ? Math.max(...scored.map(pct)) : null,
        ready: scored.some((a) => a.evaluation!.readyToSubmit),
      };
    }),
  );
});
