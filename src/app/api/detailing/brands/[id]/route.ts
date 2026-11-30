import { DOCTOR_STYLES, SITUATIONS } from "@/core/detailing/seed";
import { repo } from "@/server/store";
import { getBrand } from "@/server/detailing";
import { ok, ORG, route, type Params } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const brand = getBrand((await params).id);
  const rep = new URL(req.url).searchParams.get("rep") ?? "";
  const history = (await repo.listDetailing(ORG, { brandId: brand.id, repName: rep }))
    .filter((a) => a.evaluation)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 20)
    .map((a) => ({ id: a.id, at: a.startedAt, mode: a.mode, styleId: a.styleId, situationId: a.situationId, coverageLabel: a.evaluation!.coverageLabel, pct: Math.round((100 * a.evaluation!.assessedPoints) / Math.max(1, a.evaluation!.assessedMax)), ready: a.evaluation!.readyToSubmit, compliancePassed: a.evaluation!.compliancePassed, transcriptKept: a.transcriptKept }));
  return ok({ brand, styles: DOCTOR_STYLES, situations: SITUATIONS, history });
});
