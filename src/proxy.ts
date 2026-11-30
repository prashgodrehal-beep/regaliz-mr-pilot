import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, SALES_APIS, SALES_PAGES, accessToken } from "@/server/pilot";

const under = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isApi = path.startsWith("/api/");

  // 1. Shared access code (optional).
  const code = (process.env.VP_ACCESS_CODE ?? "").trim();
  if (code && path !== "/access" && path !== "/api/access") {
    const have = req.cookies.get(ACCESS_COOKIE)?.value;
    if (have !== (await accessToken(code))) {
      if (isApi) return NextResponse.json({ error: "Enter the access code first." }, { status: 401 });
      const url = new URL("/access", req.url);
      if (path !== "/") url.searchParams.set("next", path);
      return NextResponse.redirect(url);
    }
  }

  // 2. Pilot mode: MR detailing only.
  if ((process.env.VP_PILOT_NAME ?? "").trim()) {
    if (isApi && under(path, SALES_APIS)) return NextResponse.json({ error: "Not available in this pilot." }, { status: 404 });
    if (!isApi && (path === "/" || under(path, SALES_PAGES))) return NextResponse.redirect(new URL("/detailing", req.url));
  }
  return NextResponse.next();
}

export const config = {
  // Everything except Next's own files and public assets (anything with a file extension).
  matcher: ["/((?!_next/|.*\\.[a-zA-Z0-9]+$).*)"],
};
