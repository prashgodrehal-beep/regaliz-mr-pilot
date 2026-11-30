import { repo } from "@/server/store";
import { applyRedactions, suggestRedactions } from "@/core/scenarioGen";
import { fail, ok, route, type Params } from "@/server/http";

/** Applies all automatic redaction suggestions. The manager still reviews before generating. */
export const POST = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const s = await repo.getSource(id);
  if (!s) return fail("Source not found", 404);
  const lines = applyRedactions(s.lines, suggestRedactions(s.lines));
  const saved = await repo.saveSource({ ...s, lines, redactionReviewed: false });
  return ok({ source: saved, suggestions: suggestRedactions(saved.lines) });
});
