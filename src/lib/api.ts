import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";
import { AppError, toErrorPayload } from "./errors";
import { rateLimit } from "./redis";

/**
 * REST route helpers.
 *
 * Handlers stay small: parse, call a service, return. Everything cross-cutting
 * — error shaping, BigInt serialisation, rate limiting — lives here so no route
 * can forget it.
 */

/** JSON.stringify cannot serialise BigInt; money crosses this boundary constantly. */
export function jsonSafe<T>(value: T): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = jsonSafe(v);
    return out;
  }
  return value;
}

export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(jsonSafe({ data }), init);
}

export function created<T>(data: T): NextResponse {
  return ok(data, { status: 201 });
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204 });
}

export function notFoundResponse(message = "Not found."): NextResponse {
  return NextResponse.json({ error: { code: "NOT_FOUND", message } }, { status: 404 });
}

export function fail(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: error.issues[0]?.message ?? "Some of those details aren't valid.",
          details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
      { status: 422 },
    );
  }
  const { status, body } = toErrorPayload(error);
  return NextResponse.json(body, { status });
}

/** Wraps a handler so every thrown error becomes a consistent JSON response. */
export function handler<T extends unknown[]>(
  fn: (req: NextRequest, ...args: T) => Promise<NextResponse>,
) {
  return async (req: NextRequest, ...args: T): Promise<NextResponse> => {
    try {
      return await fn(req, ...args);
    } catch (error) {
      return fail(error);
    }
  };
}

export async function parseBody<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError("BAD_REQUEST", "Expected a JSON body.");
  }
  return schema.parse(raw);
}

export function parseQuery<T>(req: NextRequest, schema: ZodType<T>): T {
  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  return schema.parse(params);
}

export function clientIp(req: NextRequest): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip");
}

/**
 * Applies a rate limit keyed on IP (and optionally a user).
 * Throws a 429 with a Retry-After hint when exceeded.
 */
export async function limit(
  req: NextRequest,
  bucket: string,
  max: number,
  windowSeconds: number,
  extraKey?: string,
): Promise<void> {
  const key = `${bucket}:${extraKey ?? clientIp(req) ?? "anon"}`;
  const result = await rateLimit(key, max, windowSeconds);
  if (!result.allowed) {
    throw new AppError("RATE_LIMITED", "Too many requests — take a breath and try again shortly.", {
      retryAfterSeconds: result.resetSeconds,
    });
  }
}
