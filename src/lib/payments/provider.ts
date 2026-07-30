import type { Cents } from "../money";

/**
 * Payments abstraction.
 *
 * Nothing in the app talks to a payment processor directly. Swapping Stripe for
 * Adyen, or adding a regional PSP, means writing one more implementation of
 * this interface — no changes to the wallet, challenge or admin layers.
 *
 * Amounts are always minor units; the provider is responsible for translating
 * to whatever its own API wants.
 */

export type PaymentIntent = {
  id: string;
  clientSecret: string;
  amountCents: Cents;
  currency: string;
  status: "requires_payment" | "processing" | "succeeded" | "failed" | "cancelled";
  /** URL the client should redirect to, for providers that need a hosted page. */
  redirectUrl?: string;
};

export type PayoutResult = {
  id: string;
  status: "pending" | "paid" | "failed";
  amountCents: Cents;
  currency: string;
  estimatedArrival?: Date;
  failureReason?: string;
};

export type PayoutDestination = {
  /** Tokenised reference. Never raw account numbers. */
  token: string;
  method: "bank_transfer" | "card" | "paypal";
  last4?: string;
  label?: string;
};

export type WebhookVerification =
  | { ok: true; eventId: string; type: string; data: Record<string, unknown> }
  | { ok: false; reason: string };

export interface PaymentsProvider {
  readonly name: string;
  /** True when the provider only simulates money movement. */
  readonly sandbox: boolean;

  createDepositIntent(params: {
    userId: string;
    amountCents: Cents;
    currency: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<PaymentIntent>;

  getDepositIntent(id: string): Promise<PaymentIntent | null>;

  /** Test-affordance: mock providers use this to complete a deposit instantly. */
  confirmDepositIntent?(id: string): Promise<PaymentIntent>;

  createPayout(params: {
    userId: string;
    amountCents: Cents;
    currency: string;
    destination: PayoutDestination;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<PayoutResult>;

  getPayout(id: string): Promise<PayoutResult | null>;

  verifyWebhook(rawBody: string, signature: string | null): Promise<WebhookVerification>;
}
