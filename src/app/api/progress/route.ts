import { repo } from "@/server/store";
import { ok, ORG, route } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * Progress by rep / scenario / skill. Attempts are only averaged together when they share
 * the same rubric version AND the same evidence coverage (which criteria were assessed).
 */
export const GET = route(async () => {
  const attempts = (await repo.listAttempts(ORG)).filter((a) => a.evaluation);
  const scenarios = new Map((await repo.listScenarios(ORG)).map((s) => [s.id, s]));
  type Row = { rep: string; scenarioId: string; scenarioTitle: string; rubric: string; coverage: string; attempts: number; latest: number; best: number; first: number; maxPoints: number; skills: Record<string, { sum: number; n: number; max: number }> };
  const rows = new Map<string, Row>();
  for (const a of attempts.sort((x, y) => x.startedAt.localeCompare(y.startedAt))) {
    const e = a.evaluation!;
    const coverage = e.criteria.filter((c) => c.status === "assessed").map((c) => c.id).join("+");
    const key = [a.repName, a.scenarioId, `${e.rubricId}@${e.rubricVersion}`, coverage].join("|");
    const score = a.override?.assessedPoints ?? e.assessedPoints;
    const r = rows.get(key) ?? { rep: a.repName, scenarioId: a.scenarioId, scenarioTitle: scenarios.get(a.scenarioId)?.title ?? a.scenarioId, rubric: `${e.rubricId} v${e.rubricVersion}`, coverage: e.coverageLabel.replace(/^[\d.]+\//, "…/"), attempts: 0, latest: 0, best: 0, first: score, maxPoints: e.assessedMax, skills: {} };
    r.attempts++;
    r.latest = score;
    r.best = Math.max(r.best, score);
    for (const c of e.criteria) {
      if (c.status !== "assessed") continue;
      const v = a.override?.criteria[c.id] ?? c.points!;
      const s = (r.skills[c.id] ??= { sum: 0, n: 0, max: c.maxPoints });
      s.sum += v;
      s.n++;
    }
    rows.set(key, r);
  }
  return ok({ rows: Array.from(rows.values()), note: "Practice scores only. These are not sales conversion results." });
});
