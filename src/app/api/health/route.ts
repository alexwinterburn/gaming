import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withRedis } from "@/lib/redis";

export const dynamic = "force-dynamic";

/**
 * Liveness and dependency check.
 *
 * Postgres is load-bearing, so its failure makes this unhealthy. Redis is not —
 * queues and caches degrade gracefully — so it is reported but does not fail
 * the check.
 */
export async function GET() {
  const checks: Record<string, "ok" | "down"> = {};

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = "ok";
  } catch {
    checks.database = "down";
  }

  checks.redis = await withRedis(async (r) => {
    await r.ping();
    return "ok" as const;
  }, "down" as const);

  const healthy = checks.database === "ok";

  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", checks, timestamp: new Date().toISOString() },
    { status: healthy ? 200 : 503 },
  );
}
