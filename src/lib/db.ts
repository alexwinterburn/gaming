import { PrismaClient } from "@prisma/client";

/**
 * Singleton Prisma client. Next dev-mode module reloading would otherwise leak
 * a new connection pool on every hot reload.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? [{ level: "warn", emit: "stdout" }, { level: "error", emit: "stdout" }]
        : [{ level: "error", emit: "stdout" }],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

/** Transaction client type — what `prisma.$transaction(async (tx) => ...)` hands you. */
export type Tx = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

/** Accepts either the root client or an open transaction, so services compose. */
export type Db = PrismaClient | Tx;
