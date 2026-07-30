import { handler, ok } from "@/lib/api";
import { requirePermission } from "@/lib/auth/session";
import {
  getEntrySeries,
  getGameBreakdown,
  getLtvByCohort,
  getOverview,
  getRetentionCohorts,
  getRevenueSeries,
  getSignupSeries,
} from "@/lib/analytics/service";

export const GET = handler(async () => {
  await requirePermission("analytics.read");
  const [overview, signups, revenue, entries, retention, ltv, games] = await Promise.all([
    getOverview(),
    getSignupSeries(30),
    getRevenueSeries(30),
    getEntrySeries(30),
    getRetentionCohorts(6),
    getLtvByCohort(),
    getGameBreakdown(),
  ]);
  return ok({ overview, signups, revenue, entries, retention, ltv, games });
});
