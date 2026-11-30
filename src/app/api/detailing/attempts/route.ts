import { z } from "zod";
import { repo, newId } from "@/server/store";
import { aiMode } from "@/core/ai";
import { initialDoctorState } from "@/core/detailing/engine";
import { getStyle } from "@/core/detailing/seed";
import { SituationIdSchema, StyleIdSchema } from "@/core/detailing/types";
import { getBrand } from "@/server/detailing";
import { body, fail, ok, ORG, route } from "@/server/http";

export const POST = route(async (req: Request) => {
  const b = await body(
    req,
    z.object({
      brandId: z.string(),
      repName: z.string().trim().min(1).max(60),
      mode: z.enum(["solo", "doctor"]),
      styleId: StyleIdSchema.nullable().default(null),
      situationId: SituationIdSchema.default("none"),
      channel: z.enum(["voice", "typed"]),
    }),
  );
  const brand = getBrand(b.brandId);
  if (b.mode === "doctor" && !b.styleId) return fail("Choose a doctor for a doctor call.");
  const style = b.styleId ? getStyle(b.styleId) : null;
  const a = await repo.saveDetailing({
    id: newId("det"),
    orgId: ORG,
    repName: b.repName,
    brandId: brand.id,
    brandVersion: brand.version,
    mode: b.mode,
    styleId: b.mode === "doctor" ? b.styleId : null,
    situationId: b.mode === "doctor" ? b.situationId : "none",
    channel: b.channel,
    engine: aiMode(),
    status: "in_progress",
    turns: b.mode === "doctor" && style ? [{ id: "T1", speaker: "customer", text: style.openingLine, startMs: null, endMs: null, interrupted: false, confidence: null }] : [],
    transcriptKept: true,
    doctor: initialDoctorState(),
    evaluation: null,
    evaluationError: null,
    engineNotes: [],
    startedAt: new Date().toISOString(),
    endedAt: null,
  });
  return ok(a, 201);
});
