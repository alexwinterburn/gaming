import { Queue, type JobsOptions } from "bullmq";
import { getEnv } from "../env";

/**
 * Job queues.
 *
 * Anything that can be slow, can fail transiently, or must happen on a schedule
 * goes through here rather than inline in a request. Settlement in particular
 * must be retryable without double-paying — the ledger's idempotency keys are
 * what make that safe.
 */

export const QUEUE_NAMES = {
  matchSync: "match-sync",
  settlement: "settlement",
  payouts: "payouts",
  notifications: "notifications",
  risk: "risk",
  maintenance: "maintenance",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export type JobPayloads = {
  "match-sync": { userId: string; gameAccountId: string };
  settlement: { challengeId: string };
  payouts: { reconcile: true };
  notifications: { userId: string; type: string; title: string; body: string; href?: string };
  risk: { userId: string; entryId?: string };
  maintenance: {
    task:
      | "expire-challenges"
      | "reconcile-ledger"
      | "purge-evidence"
      | "expire-sessions"
      | "refresh-priors";
  };
};

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: "exponential", delay: 2_000 },
  removeOnComplete: { age: 3_600, count: 1_000 },
  removeOnFail: { age: 86_400 },
};

const queues = new Map<string, Queue>();

function connection() {
  const url = new URL(getEnv().REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: url.password } : {}),
    maxRetriesPerRequest: null,
  };
}

export function getQueue<N extends QueueName>(name: N): Queue<JobPayloads[N]> {
  const existing = queues.get(name);
  if (existing) return existing as Queue<JobPayloads[N]>;
  const queue = new Queue(name, { connection: connection(), defaultJobOptions: DEFAULT_JOB_OPTIONS });
  queues.set(name, queue);
  return queue as Queue<JobPayloads[N]>;
}

/**
 * Enqueues a job. Never throws — a queue outage degrades us to "this happens on
 * the next scheduled sweep" rather than failing the user's request.
 */
export async function enqueue<N extends QueueName>(
  name: N,
  payload: JobPayloads[N],
  opts?: JobsOptions,
): Promise<boolean> {
  try {
    await (getQueue(name) as Queue).add(name, payload, opts);
    return true;
  } catch (err) {
    console.warn(`[queue] failed to enqueue ${name}:`, (err as Error).message);
    return false;
  }
}

/** Registers the repeatable jobs that keep the platform consistent. */
export async function scheduleRecurringJobs(): Promise<void> {
  const maintenance = getQueue(QUEUE_NAMES.maintenance);
  const payouts = getQueue(QUEUE_NAMES.payouts);

  await maintenance.add(
    "expire-challenges",
    { task: "expire-challenges" },
    { repeat: { every: 60_000 }, jobId: "repeat:expire-challenges" },
  );
  await maintenance.add(
    "reconcile-ledger",
    { task: "reconcile-ledger" },
    { repeat: { every: 15 * 60_000 }, jobId: "repeat:reconcile-ledger" },
  );
  await maintenance.add(
    "purge-evidence",
    { task: "purge-evidence" },
    { repeat: { every: 24 * 3_600_000 }, jobId: "repeat:purge-evidence" },
  );
  await maintenance.add(
    "expire-sessions",
    { task: "expire-sessions" },
    { repeat: { every: 6 * 3_600_000 }, jobId: "repeat:expire-sessions" },
  );
  await maintenance.add(
    "refresh-priors",
    { task: "refresh-priors" },
    { repeat: { every: 12 * 3_600_000 }, jobId: "repeat:refresh-priors" },
  );
  await payouts.add(
    "reconcile",
    { reconcile: true },
    { repeat: { every: 2 * 60_000 }, jobId: "repeat:reconcile-payouts" },
  );
}

export async function closeQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
}
