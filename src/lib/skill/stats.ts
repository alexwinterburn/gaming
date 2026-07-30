/**
 * Statistical primitives for the benchmark engine.
 *
 * Kept dependency-free and pure so the house model can be reasoned about,
 * unit-tested exhaustively, and replayed over historical data when tuning.
 *
 * Everything here operates on a `StatDistribution` — a recency-weighted
 * estimate of how a single player performs on a single stat.
 */

/** Which way "better" runs for a stat. */
export type Direction = "higher" | "lower";

export type DistributionShape = "normal" | "lognormal";

export type StatDistribution = {
  /** Recency-weighted mean. */
  mean: number;
  /** Recency-weighted variance. Never negative. */
  variance: number;
  /** Number of observations folded in. */
  samples: number;
  /**
   * Robust high-water mark: the ~80th percentile of everything we have ever
   * seen from this player. Anchoring partly to this is what makes deliberate
   * underperformance ineffective — see `effectiveMean`.
   */
  ceiling: number;
  /** Signed drift per match over the trailing window. */
  trend: number;
  /**
   * Count and ratio stats are bounded below at zero and right-skewed, so a
   * normal fit understates the upper tail and hands out targets that are too
   * easy. Lognormal is the default for those.
   */
  shape: DistributionShape;
};

export const EMPTY_DISTRIBUTION: StatDistribution = {
  mean: 0,
  variance: 0,
  samples: 0,
  ceiling: 0,
  trend: 0,
  shape: "lognormal",
};

/* ------------------------------------------------------------------ Math */

/** Abramowitz & Stegun 7.1.26. Max absolute error ~1.5e-7. */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

/** Standard normal CDF. */
export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/**
 * Inverse standard normal CDF (Acklam's rational approximation).
 * Relative error < 1.15e-9 across the full range.
 */
export function normalQuantile(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;

  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];

  const plow = 0.02425;
  const phigh = 1 - plow;

  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p > phigh) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }

  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/* --------------------------------------------------------- Distribution */

/** Stats where a lower number is a better performance. */
export const LOWER_IS_BETTER = new Set(["deaths", "placement"]);

/** Ratio and rate stats sit closer to normal than count stats do. */
const NORMAL_SHAPED = new Set(["headshotPct", "accuracy", "winRate", "kd"]);

export function directionFor(stat: string): Direction {
  return LOWER_IS_BETTER.has(stat) ? "lower" : "higher";
}

export function shapeFor(stat: string): DistributionShape {
  return NORMAL_SHAPED.has(stat) ? "normal" : "lognormal";
}

/**
 * Folds one observation into a distribution.
 *
 * Uses exponentially-weighted mean and variance so recent form dominates,
 * but with a hard floor on the weight for the first handful of samples so a
 * new player's estimate converges quickly instead of dragging for 20 games.
 *
 * `alpha` is the smoothing factor: higher = more reactive to recent play.
 */
export function observe(
  dist: StatDistribution,
  value: number,
  opts: { alpha?: number; stat?: string } = {},
): StatDistribution {
  if (!Number.isFinite(value) || value < 0) return dist;

  const shape = dist.samples === 0 && opts.stat ? shapeFor(opts.stat) : dist.shape;

  if (dist.samples === 0) {
    return {
      mean: value,
      // A single observation carries no variance information. Seed with a
      // generous prior so early targets stay conservative until we know more.
      variance: Math.pow(value * 0.4, 2),
      samples: 1,
      ceiling: value,
      trend: 0,
      shape,
    };
  }

  const baseAlpha = opts.alpha ?? 0.18;
  const alpha = Math.max(baseAlpha, 1 / (dist.samples + 1));

  const delta = value - dist.mean;
  const mean = dist.mean + alpha * delta;
  // West's incremental EW variance: variance tracks deviation from the
  // *previous* mean, which keeps the estimate stable when the mean is moving.
  const variance = Math.max(0, (1 - alpha) * (dist.variance + alpha * delta * delta));

  // Ceiling ratchets up quickly on a new personal best but decays very slowly,
  // so five deliberately bad games barely move it.
  const ceiling = value > dist.ceiling ? value : dist.ceiling * 0.995 + value * 0.005;

  return {
    mean,
    variance,
    samples: dist.samples + 1,
    ceiling,
    trend: dist.trend * 0.8 + delta * 0.2,
    shape,
  };
}

export function stdDev(dist: StatDistribution): number {
  return Math.sqrt(Math.max(dist.variance, 0));
}

/** Coefficient of variation — how volatile this player is on this stat. */
export function volatility(dist: StatDistribution): number {
  if (dist.mean <= 0) return 0;
  return stdDev(dist) / dist.mean;
}

/**
 * The mean the target is actually built from.
 *
 * A pure recency-weighted mean is trivially gamed: throw five matches, get an
 * easy target, then play normally and collect. Blending in the player's
 * demonstrated ceiling defeats that — the more a player's recent form sits
 * below what they have already proven they can do, the more the target leans on
 * the ceiling instead.
 *
 * A genuinely declining player is barely affected, because their ceiling decays
 * toward their new level over time.
 */
export function effectiveMean(dist: StatDistribution, direction: Direction = "higher"): number {
  if (dist.samples < 3 || dist.ceiling <= 0) return dist.mean;

  // For lower-is-better stats the "ceiling" is a floor; sandbagging means
  // inflating the number, so the blend runs the other way.
  if (direction === "lower") return dist.mean;

  const gap = (dist.ceiling - dist.mean) / Math.max(dist.ceiling, 1e-9);
  // gap 0   -> playing at their ceiling, no adjustment
  // gap 0.5 -> recent form is half their proven best, pull 25% toward ceiling
  const pull = clamp(gap, 0, 0.6) * 0.5;
  return dist.mean * (1 - pull) + dist.ceiling * pull;
}

/**
 * Empirical-Bayes shrinkage toward a population prior.
 *
 * With few samples a player's own numbers are noise. Shrinking toward the prior
 * stops both failure modes: an unwinnable target from two lucky games, and a
 * free win from two bad ones. Weight decays as evidence accumulates.
 */
export function shrink(
  dist: StatDistribution,
  prior: { mean: number; variance: number },
  priorStrength = 6,
): StatDistribution {
  if (dist.samples === 0) {
    return { ...EMPTY_DISTRIBUTION, ...prior, samples: 0, ceiling: prior.mean, shape: dist.shape };
  }

  const w = dist.samples / (dist.samples + priorStrength);
  return {
    ...dist,
    mean: dist.mean * w + prior.mean * (1 - w),
    // Uncertainty about the mean itself widens the effective spread for
    // low-sample players, which is exactly what should happen.
    variance: dist.variance * w + prior.variance * (1 - w) + (1 - w) * Math.pow(dist.mean - prior.mean, 2),
  };
}

/* -------------------------------------------------- Probability & targets */

/**
 * P(player beats `target` in a single match).
 *
 * For higher-is-better stats this is P(X >= target); for lower-is-better it is
 * P(X <= target).
 */
export function winProbability(
  dist: StatDistribution,
  target: number,
  direction: Direction = "higher",
): number {
  const sd = stdDev(dist);
  if (dist.samples === 0) return 0.5;
  if (sd <= 1e-9) {
    const meets = direction === "higher" ? dist.mean >= target : dist.mean <= target;
    return meets ? 0.99 : 0.01;
  }

  let z: number;
  if (dist.shape === "lognormal" && dist.mean > 0 && target > 0) {
    // Method of moments: fit mu/sigma of the underlying normal from the
    // observed mean and variance.
    const cv2 = dist.variance / (dist.mean * dist.mean);
    const sigma = Math.sqrt(Math.log(1 + cv2));
    const mu = Math.log(dist.mean) - (sigma * sigma) / 2;
    z = (Math.log(target) - mu) / Math.max(sigma, 1e-9);
  } else {
    z = (target - dist.mean) / sd;
  }

  const pBelow = normalCdf(z);
  const p = direction === "higher" ? 1 - pBelow : pBelow;
  // Never claim certainty: a model this simple should not promise 0% or 100%.
  return clamp(p, 0.005, 0.995);
}

/**
 * Inverse of `winProbability` — the target value a player has exactly `p`
 * chance of hitting. This is the primitive the house model is built on.
 */
export function targetForProbability(
  dist: StatDistribution,
  p: number,
  direction: Direction = "higher",
): number {
  const probability = clamp(p, 0.01, 0.99);
  const sd = stdDev(dist);
  if (dist.samples === 0 || sd <= 1e-9) return dist.mean;

  // Quantile of the *achievement* distribution: for higher-is-better we want
  // the (1-p) quantile, because exceeding it happens with probability p.
  const q = direction === "higher" ? 1 - probability : probability;
  const z = normalQuantile(q);

  if (dist.shape === "lognormal" && dist.mean > 0) {
    const cv2 = dist.variance / (dist.mean * dist.mean);
    const sigma = Math.sqrt(Math.log(1 + cv2));
    const mu = Math.log(dist.mean) - (sigma * sigma) / 2;
    return Math.exp(mu + sigma * z);
  }

  return dist.mean + z * sd;
}

/** Where a value sits in the player's own distribution, as a percentile. */
export function percentileOf(dist: StatDistribution, value: number): number {
  return clamp(1 - winProbability(dist, value, "higher"), 0, 1);
}
