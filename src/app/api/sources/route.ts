import { z } from "zod";
import { repo, newId } from "@/server/store";
import { parseTranscript, suggestRedactions } from "@/core/scenarioGen";
import { body, fail, ok, ORG, route } from "@/server/http";

export const dynamic = "force-dynamic";
export const GET = route(async () => ok(await repo.listSources(ORG)));

export const POST = route(async (req: Request) => {
  const b = await body(
    req,
    z.object({
      title: z.string().min(2).max(120),
      playbookId: z.string(),
      raw: z.string().min(20, "Transcript is too short").max(200_000),
      approvedForTraining: z.literal(true, { errorMap: () => ({ message: "Confirm the recording is approved for training use" }) }),
    }),
  );
  if (!(await repo.getPlaybook(b.playbookId))) return fail("Choose a playbook");
  const lines = parseTranscript(b.raw);
  if (lines.length < 4) return fail("Could not find at least 4 lines of conversation. Use one line per turn, e.g. “Rep: …” / “Customer: …”.");
  const src = await repo.saveSource({
    id: newId("src"),
    orgId: ORG,
    title: b.title,
    playbookId: b.playbookId,
    kind: "transcript",
    approvedForTraining: true,
    lines,
    redactionReviewed: false,
    discrepancies: [],
    generatedScenarioIds: [],
    createdAt: new Date().toISOString(),
  });
  return ok({ source: src, suggestions: suggestRedactions(lines) }, 201);
});
