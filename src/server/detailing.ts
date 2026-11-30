import { repo } from "./store";
import { HttpError } from "./http";
import { DETAILING_BRANDS, getSituation, getStyle } from "@/core/detailing/seed";

export function getBrand(id: string) {
  const b = DETAILING_BRANDS.find((x) => x.id === id);
  if (!b) throw new HttpError("Brand not found", 404);
  return b;
}

export async function loadDetailing(id: string) {
  const attempt = await repo.getDetailing(id);
  if (!attempt) throw new HttpError("Practice attempt not found", 404);
  const brand = getBrand(attempt.brandId);
  const style = attempt.styleId ? getStyle(attempt.styleId) ?? null : null;
  return { attempt, brand, style, situation: getSituation(attempt.situationId) };
}
