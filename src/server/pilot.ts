/**
 * Pilot mode: a client-branded build that shows only MR detailing.
 * Set VP_PILOT_NAME (e.g. "Regaliz Pilot") to turn it on. Optional VP_ACCESS_CODE asks every visitor for a shared code once.
 */
export interface PilotConfig {
  enabled: boolean;
  name: string;
  accessCode: boolean;
}

export function pilotConfig(): PilotConfig {
  const name = (process.env.VP_PILOT_NAME ?? "").trim();
  return { enabled: name.length > 0, name, accessCode: (process.env.VP_ACCESS_CODE ?? "").trim().length > 0 };
}

/** Pages and APIs that belong to sales practice — hidden in pilot mode. */
export const SALES_PAGES = ["/practice", "/studio", "/review", "/progress"];
export const SALES_APIS = ["/api/playbooks", "/api/scenarios", "/api/sources", "/api/attempts", "/api/progress", "/api/tts"];

export const ACCESS_COOKIE = "vp_access";

export async function accessToken(code: string): Promise<string> {
  const data = new TextEncoder().encode(`vp-access:${code.trim()}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
