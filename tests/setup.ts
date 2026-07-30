import { config } from "dotenv";

/**
 * Test bootstrap.
 *
 * Integration tests run against a real Postgres — the ledger's guarantees are
 * enforced by transactions and constraints, so testing them against a mock
 * would test nothing that matters.
 */
config({ path: ".env.test", quiet: true });
config({ path: ".env", override: false, quiet: true });

// NODE_ENV is typed readonly by @types/node; the assignment is legitimate here
// because the test runner owns the process environment.
(process.env as Record<string, string>).NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL?.replace(/\/podium(\?|$)/, "/podium_test$1") ??
  "postgresql://podium:podium@localhost:5432/podium_test";

process.env.AUTH_SECRET ??= "test-only-secret-at-least-32-characters-long-xxxxx";
process.env.ENCRYPTION_KEY ??= "test-only-encryption-key-at-least-32-chars-xxxxx";
process.env.PAYMENTS_PROVIDER = "mock";
process.env.CONNECTOR_MODE = "mock";
process.env.EMAIL_PROVIDER = "console";
