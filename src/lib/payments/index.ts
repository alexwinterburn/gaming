import { getEnv } from "../env";
import { MockPaymentsProvider } from "./mock-provider";
import { StripePaymentsProvider } from "./stripe-provider";
import type { PaymentsProvider } from "./provider";

export * from "./provider";
export { MockPaymentsProvider } from "./mock-provider";
export { StripePaymentsProvider } from "./stripe-provider";

let instance: PaymentsProvider | null = null;

export function getPaymentsProvider(): PaymentsProvider {
  if (instance) return instance;
  const env = getEnv();

  instance =
    env.PAYMENTS_PROVIDER === "stripe"
      ? new StripePaymentsProvider(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, {
          // Live payouts stay off until a deployment explicitly turns them on.
          payoutsEnabled: false,
        })
      : new MockPaymentsProvider(env.MATCH_WEBHOOK_SECRET);

  return instance;
}

/** Test seam. */
export function setPaymentsProvider(provider: PaymentsProvider | null): void {
  instance = provider;
}
