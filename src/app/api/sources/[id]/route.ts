import { z } from "zod";
import { repo } from "@/server/store";
import { SourceLineSchema } from "@/core/types";
import { suggestRedactions } from "@/core/scenarioGen";
import { body, fail, ok, route, type Params } from "@/server/http";

export const dynamic = "force-dynamic";
export const GET = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const s = await repo.getSource((await params).id);
  return s ? ok({ source: s, suggestions: suggestRedactions(s.lines) }) : fail("Source not found", 404);
});

/** Manager fixes speaker labels / transcript errors / redactions. Any edit resets the redaction review. */
export const PUT = route(async (req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  const s = await repo.getSource(id);
  if (!s) return fail("Source not found", 404);
  const b = await body(req, z.object({ lines: z.array(SourceLineSchema).min(1), redactionReviewed: z.boolean() }));
  return ok(await repo.saveSource({ ...s, lines: b.lines, redactionReviewed: b.redactionReviewed }));
});

export const DELETE = route(async (_req: Request, { params }: Params<{ id: string }>) => {
  const { id } = await params;
  if (!(await repo.getSource(id))) return fail("Source not found", 404);
  await repo.deleteSource(id);
  return ok({ deleted: id });
});
