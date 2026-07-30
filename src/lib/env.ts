import { z } from "zod";

/**
 * Validated environment. Import from server code only.
 *
 * Anything that would let the app silently run in a half-configured state is a
 * hard failure here rather than a mysterious runtime error three layers down.
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),

  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  ENCRYPTION_KEY: z.string().min(32, "ENCRYPTION_KEY must be at least 32 characters"),

  NEXT_PUBLIC_APP_URL: z.string().default("http://localhost:3000"),

  PAYMENTS_PROVIDER: z.enum(["mock", "stripe"]).default("mock"),
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),

  CONNECTOR_MODE: z.enum(["mock", "live"]).default("mock"),
  RIOT_API_KEY: z.string().optional().default(""),
  STEAM_API_KEY: z.string().optional().default(""),
  EPIC_CLIENT_ID: z.string().optional().default(""),
  EPIC_CLIENT_SECRET: z.string().optional().default(""),
  ACTIVISION_API_KEY: z.string().optional().default(""),
  BATTLENET_CLIENT_ID: z.string().optional().default(""),
  BATTLENET_CLIENT_SECRET: z.string().optional().default(""),

  MATCH_WEBHOOK_SECRET: z.string().default("dev-match-webhook-secret"),

  EMAIL_PROVIDER: z.enum(["console", "smtp"]).default("console"),
  EMAIL_FROM: z.string().default("no-reply@podium.local"),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.string().optional().default("587"),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.PAYMENTS_PROVIDER === "stripe" && !parsed.data.STRIPE_SECRET_KEY) {
    throw new Error("PAYMENTS_PROVIDER=stripe requires STRIPE_SECRET_KEY");
  }
  cached = parsed.data;
  return cached;
}

export const isProduction = () => getEnv().NODE_ENV === "production";
export const isTest = () => getEnv().NODE_ENV === "test";
