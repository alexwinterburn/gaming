import { randomUUID } from "node:crypto";
import { hmacSha256, safeEqual } from "../crypto";
import type {
  PaymentIntent,
  PaymentsProvider,
  PayoutDestination,
  PayoutResult,
  WebhookVerification,
} from "./provider";
import type { Cents } from "../money";

/**
 * In-memory sandbox provider.
 *
 * Behaves like a real PSP in the ways that matter for correctness testing:
 * intents start unpaid, payouts settle asynchronously, and webhooks are
 * signature-verified. It deterministically fails a small slice of traffic so
 * failure paths get exercised in development instead of in production.
 */
type IntentRecord = PaymentIntent & { userId: string; createdAt: number };
type PayoutRecord = PayoutResult & { userId: string; destination: PayoutDestination; createdAt: number };

const intents = new Map<string, IntentRecord>();
const payouts = new Map<string, PayoutRecord>();
const idempotency = new Map<string, string>();

/** Deterministic per-key failure so tests are reproducible. */
function shouldFail(key: string, ratePercent: number): boolean {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % 100 < ratePercent;
}

export class MockPaymentsProvider implements PaymentsProvider {
  readonly name = "mock";
  readonly sandbox = true;

  constructor(private readonly webhookSecret: string = "mock-webhook-secret") {}

  async createDepositIntent(params: {
    userId: string;
    amountCents: Cents;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<PaymentIntent> {
    const existingId = idempotency.get(`intent:${params.idempotencyKey}`);
    if (existingId) {
      const existing = intents.get(existingId);
      if (existing) return stripInternal(existing);
    }

    const id = `pi_mock_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const record: IntentRecord = {
      id,
      clientSecret: `${id}_secret_${randomUUID().slice(0, 8)}`,
      amountCents: params.amountCents,
      currency: params.currency,
      status: "requires_payment",
      userId: params.userId,
      createdAt: Date.now(),
    };
    intents.set(id, record);
    idempotency.set(`intent:${params.idempotencyKey}`, id);
    return stripInternal(record);
  }

  async getDepositIntent(id: string): Promise<PaymentIntent | null> {
    const record = intents.get(id);
    return record ? stripInternal(record) : null;
  }

  async confirmDepositIntent(id: string): Promise<PaymentIntent> {
    const record = intents.get(id);
    if (!record) throw new Error(`Unknown payment intent ${id}`);
    // ~4% of confirmations fail, mirroring realistic card decline rates.
    record.status = shouldFail(id, 4) ? "failed" : "succeeded";
    intents.set(id, record);
    return stripInternal(record);
  }

  async createPayout(params: {
    userId: string;
    amountCents: Cents;
    currency: string;
    destination: PayoutDestination;
    idempotencyKey: string;
  }): Promise<PayoutResult> {
    const existingId = idempotency.get(`payout:${params.idempotencyKey}`);
    if (existingId) {
      const existing = payouts.get(existingId);
      if (existing) return stripPayout(existing);
    }

    const id = `po_mock_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const failing = shouldFail(params.idempotencyKey, 3);
    const record: PayoutRecord = {
      id,
      status: failing ? "failed" : "pending",
      amountCents: params.amountCents,
      currency: params.currency,
      estimatedArrival: new Date(Date.now() + 2 * 86_400_000),
      failureReason: failing ? "destination_unavailable" : undefined,
      userId: params.userId,
      destination: params.destination,
      createdAt: Date.now(),
    };
    payouts.set(id, record);
    idempotency.set(`payout:${params.idempotencyKey}`, id);
    return stripPayout(record);
  }

  async getPayout(id: string): Promise<PayoutResult | null> {
    const record = payouts.get(id);
    if (!record) return null;
    // Pending payouts self-settle after a simulated banking delay.
    if (record.status === "pending" && Date.now() - record.createdAt > 5_000) {
      record.status = "paid";
      payouts.set(id, record);
    }
    return stripPayout(record);
  }

  async verifyWebhook(rawBody: string, signature: string | null): Promise<WebhookVerification> {
    if (!signature) return { ok: false, reason: "Missing signature header" };
    const expected = hmacSha256(this.webhookSecret, rawBody);
    if (!safeEqual(expected, signature)) return { ok: false, reason: "Signature mismatch" };
    try {
      const parsed = JSON.parse(rawBody) as { id?: string; type?: string; data?: Record<string, unknown> };
      if (!parsed.id || !parsed.type) return { ok: false, reason: "Malformed event" };
      return { ok: true, eventId: parsed.id, type: parsed.type, data: parsed.data ?? {} };
    } catch {
      return { ok: false, reason: "Invalid JSON" };
    }
  }

  /** Test helper — signs a payload the way the provider would. */
  sign(rawBody: string): string {
    return hmacSha256(this.webhookSecret, rawBody);
  }

  /** Test helper — clears all in-memory state. */
  reset(): void {
    intents.clear();
    payouts.clear();
    idempotency.clear();
  }
}

function stripInternal(r: IntentRecord): PaymentIntent {
  const { userId: _u, createdAt: _c, ...rest } = r;
  return rest;
}

function stripPayout(r: PayoutRecord): PayoutResult {
  const { userId: _u, destination: _d, createdAt: _c, ...rest } = r;
  return rest;
}
