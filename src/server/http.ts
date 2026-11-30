import { NextResponse } from "next/server";
import { z } from "zod";

export const ORG = "demo-org"; // Single demo org until auth lands (Supabase phase).

export function ok(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}
export function fail(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function body<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError("Request body must be JSON", 400);
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new HttpError(`Invalid request: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, 400);
  return r.data;
}

export class HttpError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A) => {
    try {
      return await fn(...args);
    } catch (e: any) {
      if (e instanceof HttpError) return fail(e.message, e.status);
      console.error(e);
      if (typeof e?.message === "string" && e.message.startsWith("DATABASE_URL is not set")) {
        return fail("The database isn't connected yet. Set DATABASE_URL in the hosting settings and redeploy.", 503);
      }
      return fail("Something went wrong on the server. Your work is saved; please try again.", 500);
    }
  };
}

export type Params<P> = { params: Promise<P> };
