import "dotenv/config";
import { Worker, type Job } from "bullmq";
import { getEnv } from "../env";
import { prisma } from "../db";
import { QUEUE_NAMES, scheduleRecurringJobs, type JobPayloads } from "./index";
import { processExpiredChallenges, settleChallenge } from "../challenges/service";
import { reconcilePayouts } from "../wallet/withdrawals";
import { findImbalancedTransactions, reconcileAccount } from "../wallet/ledger";
import { syncMatches } from "../games/linking";
import { evaluateUserRisk } from "../fraud/service";
import { notify } from "../notifications/service";
import { refreshAllPriors } from "../skill/priors";
import { getCalibrationReport } from "../skill/calibration";

/**
 * Background worker process. Run with `npm run worker`.
 *
 * Kept in one process for local development; in production each queue would get
 * its own deployment so a slow match sync cannot starve settlement.
 */

function connection() {
  const url = new URL(getEnv().REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: url.password } : {}),
    maxRetriesPerRequest: null,
  };
}

const workers: Worker[] = [];

function register<N extends keyof JobPayloads>(
  name: N,
  concurrency: number,
  handle: (job: Job<JobPayloads[N]>) => Promise<void>,
) {
  const worker = new Worker(name as string, handle as never, {
    connection: connection(),
    concurrency,
  });
  worker.on("failed", (job, err) => {
    console.error(`[worker:${name}] job ${job?.id} failed:`, err.message);
  });
  worker.on("completed", (job) => {
    if (process.env.NODE_ENV === "development") {
      console.info(`[worker:${name}] job ${job.id} ok`);
    }
  });
  workers.push(worker);
}

register(QUEUE_NAMES.matchSync, 5, async (job) => {
  const { userId, gameAccountId } = job.data;
  const result = await syncMatches({ userId, gameAccountId });
  console.info(`[match-sync] ${gameAccountId}: imported ${result.imported}, rated ${result.rated}`);
});

register(QUEUE_NAMES.settlement, 2, async (job) => {
  const result = await settleChallenge({ challengeId: job.data.challengeId });
  if (result) {
    console.info(
      `[settlement] ${job.data.challengeId}: ${result.outcomes.length} entries, ${Number(result.totalPaidCents)} cents paid`,
    );
  }
});

register(QUEUE_NAMES.payouts, 1, async () => {
  const result = await reconcilePayouts();
  if (result.paid || result.failed) {
    console.info(`[payouts] paid ${result.paid}, failed ${result.failed}`);
  }
});

register(QUEUE_NAMES.notifications, 10, async (job) => {
  const { userId, type, title, body, href } = job.data;
  await notify({ userId, type: type as never, title, body, href });
});

register(QUEUE_NAMES.risk, 5, async (job) => {
  await evaluateUserRisk(job.data.userId, {}, { entryId: job.data.entryId ?? null });
});

register(QUEUE_NAMES.maintenance, 1, async (job) => {
  switch (job.data.task) {
    case "expire-challenges": {
      const result = await processExpiredChallenges();
      if (result.locked || result.expired) {
        console.info(`[maintenance] locked ${result.locked}, expired ${result.expired}`);
      }
      // Anything that finished its verification pass is ready to settle.
      const ready = await prisma.challenge.findMany({
        where: {
          status: "AWAITING_VERIFICATION",
          entries: { none: { verifications: { some: { status: { in: ["MANUAL_REVIEW", "AUTO_PENDING", "ESCALATED"] } } } } },
        },
        select: { id: true },
        take: 25,
      });
      for (const c of ready) await settleChallenge({ challengeId: c.id });
      break;
    }

    case "reconcile-ledger": {
      const imbalanced = await findImbalancedTransactions();
      if (imbalanced.length > 0) {
        // This should be impossible. If it happens, it is a P0 — an imbalanced
        // ledger means money was created or destroyed.
        console.error(
          `[LEDGER ALERT] ${imbalanced.length} imbalanced transactions:`,
          imbalanced.map((t) => t.id).join(", "),
        );
      }
      const accounts = await prisma.ledgerAccount.findMany({ select: { id: true } });
      let drifted = 0;
      for (const a of accounts) {
        const result = await reconcileAccount(a.id);
        if (result.drift !== 0n) {
          drifted += 1;
          console.warn(`[ledger] corrected drift of ${result.drift} on account ${a.id}`);
        }
      }
      if (drifted > 0) console.warn(`[ledger] repaired ${drifted} cached balances`);
      break;
    }

    case "purge-evidence": {
      const purged = await prisma.verificationEvidence.deleteMany({
        where: { retainUntil: { lt: new Date() } },
      });
      if (purged.count > 0) {
        console.info(`[maintenance] purged ${purged.count} expired evidence records`);
      }
      break;
    }

    case "refresh-priors": {
      // Population priors shrink low-sample players toward their title's mean.
      // They drift as the player base grows, so they are recomputed on a cycle.
      const result = await refreshAllPriors();
      console.info(`[maintenance] refreshed ${result.stats} priors across ${result.games} games`);

      // While we are here, check the model is still telling the truth. A model
      // that has drifted generous is a slow, silent loss.
      const calibration = await getCalibrationReport();
      if (calibration.verdict === "too_generous") {
        console.error(
          `[MODEL ALERT] under-pricing: quoted ${(calibration.meanPredicted * 100).toFixed(1)}% vs realised ${(calibration.meanActual * 100).toFixed(1)}% over ${calibration.entries} settled entries`,
        );
      } else if (calibration.verdict !== "insufficient_data") {
        console.info(
          `[model] ${calibration.verdict}: quoted ${(calibration.meanPredicted * 100).toFixed(1)}% vs realised ${(calibration.meanActual * 100).toFixed(1)}% (Brier ${calibration.brierScore})`,
        );
      }
      break;
    }

    case "expire-sessions": {
      const result = await prisma.session.deleteMany({
        where: { expiresAt: { lt: new Date(Date.now() - 30 * 86_400_000) } },
      });
      if (result.count > 0) console.info(`[maintenance] pruned ${result.count} old sessions`);
      break;
    }
  }
});

async function main() {
  await scheduleRecurringJobs();
  console.info(`[worker] running ${workers.length} workers`);
}

async function shutdown(signal: string) {
  console.info(`[worker] ${signal} — draining`);
  await Promise.all(workers.map((w) => w.close()));
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

main().catch((err) => {
  console.error("[worker] fatal:", err);
  process.exit(1);
});
