import { NextResponse } from "next/server";
import { ACCESS_COOKIE, accessToken } from "@/server/pilot";

export const dynamic = "force-dynamic";

/** Form post from /access. Sets a 30-day cookie when the code matches. */
export async function POST(req: Request) {
  const code = (process.env.VP_ACCESS_CODE ?? "").trim();
  const form = await req.formData().catch(() => null);
  const given = String(form?.get("code") ?? "").trim();
  const nextRaw = String(form?.get("next") ?? "/detailing");
  const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/detailing";
  if (!code) return NextResponse.redirect(new URL(next, req.url), 303);
  if (given !== code) return NextResponse.redirect(new URL(`/access?wrong=1&next=${encodeURIComponent(next)}`, req.url), 303);
  const res = NextResponse.redirect(new URL(next, req.url), 303);
  res.cookies.set(ACCESS_COOKIE, await accessToken(code), {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(req.url).protocol === "https:",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
