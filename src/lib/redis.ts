import Redis from "ioredis";
import { getEnv } from "./env";

/**
 * Redis connection pool.
 *
 * Redis is treated as strictly optional infrastructure: it backs queues,
 * rate limits and short-lived caches. Every consumer degrades gracefully when
 * it is unreachable, because a dead cache must never take down the money path.
 */
const globalForRedis = globalThis as unknown as { redis?: Redis; redisDown?: boolean };

export function getRedis(): Redis {
  if (globalForRedis.redis) return globalForRedis.redis;
  const client = new Redis(getEnv().REDIS_URL, {
    maxRetriesPerRequest: null,
    enableOfflineQueue: false,
    lazyConnect: false,
    retryStrategy: (times) => Math.min(times * 250, 5_000),
  });
  client.on("error", (err) => {
    if (!globalForRedis.redisDown) {
      globalForRedis.redisDown = true;
      console.warn("[redis] unavailable:", err.message);
    }
  });
  client.on("ready", () => {
    globalForRedis.redisDown = false;
  });
  globalForRedis.redis = client;
  return client;
}

/**
 * Closes the shared connection. Scripts (seed, one-shot jobs) must call this or
 * the open socket keeps the Node process alive after their work is done.
 */
export async function closeRedis(): Promise<void> {
  const client = globalForRedis.redis;
  if (!client) return;
  globalForRedis.redis = undefined;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

/** Runs a redis operation, returning `fallback` if redis is unavailable. */
export async function withRedis<T>(fn: (r: Redis) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn(getRedis());
  } catch {
    return fallback;
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const raw = await withRedis((r) => r.get(key), null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
  await withRedis((r) => r.set(key, JSON.stringify(value), "EX", ttlSeconds), null);
}

export async function cacheDel(...keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await withRedis((r) => r.del(...keys), 0);
}

/**
 * Fixed-window rate limiter. Fails open — if redis is down we would rather
 * serve traffic than lock every user out.
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; remaining: number; resetSeconds: number }> {
  return withRedis(
    async (r) => {
      const bucket = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
      const count = await r.incr(bucket);
      if (count === 1) await r.expire(bucket, windowSeconds);
      const ttl = await r.ttl(bucket);
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        resetSeconds: ttl > 0 ? ttl : windowSeconds,
      };
    },
    { allowed: true, remaining: limit, resetSeconds: windowSeconds },
  );
}

/**
 * Best-effort distributed lock. Used to serialise settlement of a single
 * challenge across workers. The database still enforces correctness via
 * transactions and idempotency keys — this only reduces contention.
 */
export async function withLock<T>(
  name: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T | null> {
  const token = Math.random().toString(36).slice(2);
  const acquired = await withRedis(
    (r) => r.set(`lock:${name}`, token, "PX", ttlMs, "NX"),
    "OK" as string | null,
  );
  if (acquired !== "OK") return null;
  try {
    return await fn();
  } finally {
    await withRedis(async (r) => {
      const current = await r.get(`lock:${name}`);
      if (current === token) await r.del(`lock:${name}`);
      return null;
    }, null);
  }
}
