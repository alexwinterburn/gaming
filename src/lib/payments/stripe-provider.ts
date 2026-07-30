import { AppError } from "../errors";
import type {
  PaymentIntent,
  PaymentsProvider,
  PayoutDestination,
  PayoutResult,
  WebhookVerification,
} from "./provider";
import type { Cents } from "../money";

/**
 * Stripe adapter.
 *
 * Implemented against Stripe's REST API directly (form-encoded) so the app does
 * not carry the SDK as a hard dependency. Left unwired by default:
 * `PAYMENTS_PROVIDER=mock` is the shipped configuration, and enabling this
 * path requires live credentials plus a compliance sign-off on payouts, which
 * is why `createPayout` is gated behind an explicit capability check.
 */
export class StripePaymentsProvider implements PaymentsProvider {
  readonly name = "stripe";
  readonly sandbox: boolean;

  constructor(
    private readonly secretKey: string,
    private readonly webhookSecret: string,
    private readonly opts: { payoutsEnabled?: boolean } = {},
  ) {
    if (!secretKey) throw new Error("StripePaymentsProvider requires a secret key");
    this.sandbox = secretKey.startsWith("sk_test_");
  }

  private async call<T>(path: string, body: Record<string, string>, idempotencyKey?: string): Promise<T> {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: new URLSearchParams(body).toString(),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      const err = json.error as { message?: string; code?: string } | undefined;
      throw new AppError("PAYMENT_ERROR", err?.message ?? "Payment provider rejected the request.", {
        code: err?.code,
      });
    }
    return json as T;
  }

  private async get<T>(path: string): Promise<T | null> {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, {
      headers: { Authorization: `Bearer ${this.secretKey}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new AppError("PAYMENT_ERROR", "Payment provider lookup failed.");
    return (await res.json()) as T;
  }

  async createDepositIntent(params: {
    userId: string;
    amountCents: Cents;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<PaymentIntent> {
    const raw = await this.call<StripeIntent>(
      "payment_intents",
      {
        amount: String(params.amountCents),
        currency: params.currency.toLowerCase(),
        "automatic_payment_methods[enabled]": "true",
        "metadata[userId]": params.userId,
        ...Object.fromEntries(
          Object.entries(params.metadata ?? {}).map(([k, v]) => [`metadata[${k}]`, v]),
        ),
      },
      params.idempotencyKey,
    );
    return mapIntent(raw);
  }

  async getDepositIntent(id: string): Promise<PaymentIntent | null> {
    const raw = await this.get<StripeIntent>(`payment_intents/${id}`);
    return raw ? mapIntent(raw) : null;
  }

  async createPayout(params: {
    userId: string;
    amountCents: Cents;
    currency: string;
    destination: PayoutDestination;
    idempotencyKey: string;
  }): Promise<PayoutResult> {
    if (!this.opts.payoutsEnabled) {
      throw new AppError(
        "PAYMENT_ERROR",
        "Live payouts are not enabled for this deployment. Enable them only after payout compliance review.",
      );
    }
    const raw = await this.call<StripePayout>(
      "transfers",
      {
        amount: String(params.amountCents),
        currency: params.currency.toLowerCase(),
        destination: params.destination.token,
        "metadata[userId]": params.userId,
      },
      params.idempotencyKey,
    );
    return {
      id: raw.id,
      status: raw.reversed ? "failed" : "pending",
      amountCents: BigInt(raw.amount),
      currency: raw.currency.toUpperCase(),
    };
  }

  async getPayout(id: string): Promise<PayoutResult | null> {
    const raw = await this.get<StripePayout>(`transfers/${id}`);
    if (!raw) return null;
    return {
      id: raw.id,
      status: raw.reversed ? "failed" : "paid",
      amountCents: BigInt(raw.amount),
      currency: raw.currency.toUpperCase(),
    };
  }

  /**
   * Verifies Stripe's `t=<ts>,v1=<sig>` header format.
   * Uses the platform crypto module so signature comparison stays constant-time.
   */
  async verifyWebhook(rawBody: string, signature: string | null): Promise<WebhookVerification> {
    if (!signature) return { ok: false, reason: "Missing Stripe-Signature header" };
    const { hmacSha256, safeEqual } = await import("../crypto");

    const parts = Object.fromEntries(
      signature.split(",").map((p) => p.split("=", 2) as [string, string]),
    );
    const timestamp = parts.t;
    const provided = parts.v1;
    if (!timestamp || !provided) return { ok: false, reason: "Malformed signature header" };

    // Reject anything older than 5 minutes to blunt replay attacks.
    const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (!Number.isFinite(ageSeconds) || ageSeconds > 300) {
      return { ok: false, reason: "Signature timestamp outside tolerance" };
    }

    const expected = hmacSha256(this.webhookSecret, `${timestamp}.${rawBody}`);
    if (!safeEqual(expected, provided)) return { ok: false, reason: "Signature mismatch" };

    try {
      const event = JSON.parse(rawBody) as { id: string; type: string; data: { object: Record<string, unknown> } };
      return { ok: true, eventId: event.id, type: event.type, data: event.data.object };
    } catch {
      return { ok: false, reason: "Invalid JSON body" };
    }
  }
}

type StripeIntent = {
  id: string;
  client_secret: string;
  amount: number;
  currency: string;
  status: string;
  next_action?: { redirect_to_url?: { url: string } };
};

type StripePayout = { id: string; amount: number; currency: string; reversed?: boolean };

function mapIntent(raw: StripeIntent): PaymentIntent {
  const statusMap: Record<string, PaymentIntent["status"]> = {
    requires_payment_method: "requires_payment",
    requires_confirmation: "requires_payment",
    requires_action: "requires_payment",
    processing: "processing",
    succeeded: "succeeded",
    canceled: "cancelled",
  };
  return {
    id: raw.id,
    clientSecret: raw.client_secret,
    amountCents: BigInt(raw.amount),
    currency: raw.currency.toUpperCase(),
    status: statusMap[raw.status] ?? "failed",
    redirectUrl: raw.next_action?.redirect_to_url?.url,
  };
}
