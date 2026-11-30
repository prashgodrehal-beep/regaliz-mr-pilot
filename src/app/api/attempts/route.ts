import { z } from "zod";
import { repo, newId } from "@/server/store";
import { initialState } from "@/core/customer";
import { aiMode } from "@/core/ai";
import { body, fail, ok, ORG, route } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async (req: Request) => {
  const rep = new URL(req.url).searchParams.get("rep");
  const list = (await repo.listAttempts(ORG)).filter((a) => !rep || a.repName === rep);
  return ok(list.sort((a, b) => b.startedAt.localeCompare(a.startedAt)));
});

export const POST = route(async (req: Request) => {
  const b = await body(
    req,
    z.object({ scenarioId: z.string(), repName: z.string().trim().min(1).max(60), channel: z.enum(["voice", "typed"]) }),
  );
  const s = await repo.getScenario(b.scenarioId);
  if (!s) return fail("Scenario not found", 404);
  if (s.status !== "published") return fail("This scenario is not published yet.", 409);
  const attempt = await repo.saveAttempt({
    id: newId("att"),
    orgId: ORG,
    repName: b.repName,
    scenarioId: s.id,
    scenarioVersion: s.version,
    playbookVersion: s.playbookVersion,
    rubricId: s.rubricId,
    rubricVersion: s.rubricVersion,
    channel: b.channel,
    customerEngine: aiMode(),
    status: "in_call",
    turns: [{ id: "T1", speaker: "customer", text: s.customer.openingLine, startMs: null, endMs: null, interrupted: false, confidence: null }],
    state: initialState(),
    voiceEvidence: { available: false, source: "none", quality: "none", timedRepTurns: 0 },
    repNextStep: null,
    evaluation: null,
    evaluationError: null,
    override: null,
    engineNotes: [],
    startedAt: new Date().toISOString(),
    endedAt: null,
  });
  return ok(attempt, 201);
});
