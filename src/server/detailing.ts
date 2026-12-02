import type { DetailingAttempt } from "@/core/detailing/types";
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

export interface PrevDoctor { turnId: string; startMs: number | null; endMs: number | null; interrupted: boolean; unsaid?: boolean }

/**
 * Applies what the browser reports about the doctor's last line:
 * - normally its real timing (when it played, whether the MR cut in);
 * - "unsaid": the MR was still talking when the reply arrived, so it was never played. The line is removed and the
 *   doctor's state goes back to before it, so the doctor answers everything the MR said in one go.
 */
export function applyPrevDoctor(attempt: Pick<DetailingAttempt, "turns" | "doctor" | "doctorUndo">, prev?: PrevDoctor) {
  let turns = attempt.turns;
  let doctor = attempt.doctor;
  let undone = false;
  if (prev?.unsaid) {
    const last = turns[turns.length - 1];
    if (last && last.id === prev.turnId && last.speaker === "customer" && attempt.doctorUndo?.turnId === prev.turnId) {
      turns = turns.slice(0, -1);
      doctor = attempt.doctorUndo.state;
      undone = true;
    }
  } else if (prev) {
    turns = turns.map((t) => (t.id === prev.turnId && t.speaker === "customer" ? { ...t, startMs: prev.startMs, endMs: prev.endMs, interrupted: prev.interrupted } : t));
  }
  return { turns, doctor, undone };
}
