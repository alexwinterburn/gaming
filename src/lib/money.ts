/**
 * Money helpers.
 *
 * Everything monetary in Podium is a BigInt count of minor units (cents).
 * There is no floating point anywhere in the money path — rounding only ever
 * happens at explicit, documented points (percentage splits) and always
 * conserves the total.
 */

export type Cents = bigint;

export const ZERO: Cents = 0n;

export function cents(value: number | string | bigint): Cents {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite amount");
    if (!Number.isInteger(value)) throw new Error("Amounts must be whole cents");
    return BigInt(value);
  }
  return BigInt(value);
}

/**
 * "12.50" | 12.5 (dollars) -> 1250n
 *
 * Rounds to the nearest cent. Note that some decimal literals are not exactly
 * representable as doubles — 1.005 is really 1.00499999999999989 and so rounds
 * down — which is why user-entered amounts should reach this as strings.
 */
export function fromMajor(amount: number | string): Cents {
  const n = typeof amount === "string" ? Number.parseFloat(amount) : amount;
  if (!Number.isFinite(n)) throw new Error("Invalid amount");
  return BigInt(Math.round(n * 100));
}

export function toMajor(value: Cents): number {
  return Number(value) / 100;
}

const FORMATTERS = new Map<string, Intl.NumberFormat>();

function formatter(currency: string, maximumFractionDigits: number) {
  const key = `${currency}:${maximumFractionDigits}`;
  let f = FORMATTERS.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: maximumFractionDigits,
      maximumFractionDigits,
    });
    FORMATTERS.set(key, f);
  }
  return f;
}

/**
 * Formats for display. Whole-dollar amounts drop the ".00" — money in a
 * gaming UI reads better as "$25" than "$25.00".
 */
export function formatMoney(
  value: Cents | number,
  opts: { currency?: string; forceDecimals?: boolean; signed?: boolean } = {},
): string {
  const { currency = "USD", forceDecimals = false, signed = false } = opts;
  const raw = typeof value === "bigint" ? value : BigInt(Math.round(value));
  const abs = raw < 0n ? -raw : raw;
  const decimals = forceDecimals || abs % 100n !== 0n ? 2 : 0;
  const text = formatter(currency, decimals).format(toMajor(abs));
  if (raw < 0n) return `-${text}`;
  return signed ? `+${text}` : text;
}

/** Basis points of an amount, rounded half-up. 1000 bps = 10%. */
export function applyBps(amount: Cents, bps: number): Cents {
  if (!Number.isInteger(bps) || bps < 0) throw new Error("bps must be a non-negative integer");
  const numerator = amount * BigInt(bps);
  const denominator = 10_000n;
  const q = numerator / denominator;
  const r = numerator % denominator;
  return r * 2n >= denominator ? q + 1n : q;
}

/**
 * Splits `total` across `weights` (basis points) without losing or inventing a
 * cent. Remainder from rounding goes to the largest weights first, which is the
 * convention players expect for prize pools: the top place absorbs the dust.
 */
export function splitByBps(total: Cents, weights: number[]): Cents[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new Error("Weights must sum to a positive number");

  const raw = weights.map((w) => (total * BigInt(w)) / BigInt(sum));
  let allocated = raw.reduce((a, b) => a + b, ZERO);
  let remainder = total - allocated;

  const order = weights
    .map((w, i) => ({ w, i }))
    .sort((a, b) => b.w - a.w || a.i - b.i);

  const out = [...raw];
  let cursor = 0;
  while (remainder > 0n && order.length > 0) {
    const target = order[cursor % order.length];
    out[target.i] += 1n;
    remainder -= 1n;
    cursor += 1;
  }
  allocated = out.reduce((a, b) => a + b, ZERO);
  if (allocated !== total) throw new Error("Split failed to conserve total");
  return out;
}

export const max = (a: Cents, b: Cents): Cents => (a > b ? a : b);
export const min = (a: Cents, b: Cents): Cents => (a < b ? a : b);

/** BigInt does not survive JSON.stringify; API layers use this on the way out. */
export function serialiseCents(value: Cents): number {
  return Number(value);
}
