import { createHash, randomUUID } from "node:crypto";
import type {
  ConnectorMatch,
  ConnectorProfile,
  FetchMatchesInput,
  FetchMatchesResult,
  GameConnector,
  LinkCompleteInput,
  LinkCompleteResult,
  LinkMethod,
  LinkStartResult,
  NormalisedStats,
} from "./types";

/**
 * Deterministic synthetic connector.
 *
 * Given the same account it always produces the same match history, which
 * matters more than it sounds: skill ratings, benchmarks and challenge
 * settlement all derive from these numbers, so tests and demos need them to be
 * reproducible rather than random noise.
 *
 * Each title supplies a stat profile (means and spreads) so a Warzone account
 * looks like Warzone and a CS2 account looks like CS2.
 */

export type StatProfile = {
  /** [mean, stdDev] per stat key. */
  distributions: Record<string, [number, number]>;
  modes: string[];
  maps: string[];
  winRate: number;
  matchDuration: [number, number];
  /** Titles where a numeric placement is meaningful (battle royale). */
  hasPlacement?: boolean;
  maxPlacement?: number;
};

/** Deterministic PRNG (mulberry32) seeded from a string. */
function seeded(seed: string) {
  let a = parseInt(createHash("sha256").update(seed).digest("hex").slice(0, 8), 16);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box–Muller, clamped to non-negative. */
function gaussian(rand: () => number, mean: number, stdDev: number): number {
  const u = Math.max(rand(), 1e-9);
  const v = rand();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.max(0, mean + z * stdDev);
}

export class MockGameConnector implements GameConnector {
  readonly mock = true;
  readonly supportedStats: readonly string[];

  constructor(
    readonly key: string,
    readonly publisher: string,
    readonly linkMethod: LinkMethod,
    private readonly profile: StatProfile,
    private readonly handleFormat: (handle: string) => string = (h) => h,
  ) {
    this.supportedStats = Object.keys(profile.distributions);
  }

  isConfigured(): boolean {
    return true;
  }

  async startLink(params: {
    userId: string;
    handle?: string;
    platform?: string;
    region?: string;
  }): Promise<LinkStartResult> {
    if (this.linkMethod === "oauth") {
      const state = randomUUID();
      return {
        kind: "oauth",
        authorizeUrl: `/api/connectors/${this.key}/mock-authorize?state=${state}&user=${params.userId}`,
        state,
      };
    }
    if (this.linkMethod === "in_game_code") {
      const code = `PDM-${createHash("sha256")
        .update(`${params.userId}:${this.key}`)
        .digest("hex")
        .slice(0, 6)
        .toUpperCase()}`;
      return {
        kind: "in_game_code",
        code,
        expiresAt: new Date(Date.now() + 15 * 60_000),
        instructions: `Set your in-game name to include ${code} for 60 seconds, then press Verify.`,
      };
    }

    const handle = params.handle?.trim();
    if (!handle) throw new Error("A game handle is required to link this title.");
    return { kind: "handle_lookup", profile: this.buildProfile(handle, params.platform, params.region) };
  }

  async completeLink(input: LinkCompleteInput): Promise<LinkCompleteResult> {
    const credential = input.credential.trim();
    if (!credential) throw new Error("Could not resolve a game account from those details.");

    // For handle lookup the credential *is* the handle. For OAuth and in-game
    // codes it stands in for an authorization code, so the handle is derived
    // from the whole of it — truncating would map distinct codes onto the same
    // synthetic account, which the one-account-per-publisher-identity rule
    // would then (correctly) reject.
    const handle =
      this.linkMethod === "handle_lookup"
        ? credential
        : `Player${createHash("sha256").update(credential).digest("hex").slice(0, 8)}`;

    return {
      profile: this.buildProfile(handle, input.platform, input.region),
      accessToken: `mock_at_${randomUUID()}`,
      refreshToken: `mock_rt_${randomUUID()}`,
      tokenExpiresAt: new Date(Date.now() + 30 * 86_400_000),
    };
  }

  async fetchProfile(externalId: string): Promise<ConnectorProfile | null> {
    if (!externalId) return null;
    const rand = seeded(`${this.key}:${externalId}:profile`);
    return {
      externalId,
      handle: this.handleFormat(`Player${Math.floor(rand() * 9000 + 1000)}`),
      platform: "pc",
      region: "na",
      metadata: { synthetic: true },
    };
  }

  async fetchMatches(input: FetchMatchesInput): Promise<FetchMatchesResult> {
    const limit = Math.min(input.limit ?? 20, 50);
    const offset = input.cursor ? Number.parseInt(input.cursor, 10) || 0 : 0;
    const matches: ConnectorMatch[] = [];

    for (let i = 0; i < limit; i += 1) {
      const index = offset + i;
      const rand = seeded(`${this.key}:${input.externalId}:${index}`);
      // Matches walk backwards in time, roughly 1–3 per day.
      const playedAt = new Date(Date.now() - index * (10 + rand() * 20) * 3_600_000);
      if (input.since && playedAt < input.since) break;

      matches.push(this.buildMatch(input.externalId, index, playedAt, rand));
    }

    return {
      matches,
      nextCursor: matches.length === limit ? String(offset + limit) : null,
    };
  }

  normaliseStats(raw: Record<string, unknown>): NormalisedStats {
    const out: NormalisedStats = {};
    for (const key of this.supportedStats) {
      const value = raw[key];
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    // Derive K/D where both sides are present — most objectives reference it.
    if (typeof out.kills === "number" && typeof out.deaths === "number") {
      out.kd = out.deaths === 0 ? out.kills : Number((out.kills / out.deaths).toFixed(3));
    }
    return out;
  }

  private buildProfile(handle: string, platform?: string, region?: string): ConnectorProfile {
    return {
      externalId: createHash("sha256").update(`${this.key}:${handle.toLowerCase()}`).digest("hex").slice(0, 32),
      handle: this.handleFormat(handle),
      platform: platform ?? "pc",
      region: region ?? "na",
      metadata: { synthetic: true, linkedVia: this.linkMethod },
    };
  }

  private buildMatch(
    externalId: string,
    index: number,
    playedAt: Date,
    rand: () => number,
  ): ConnectorMatch {
    const stats: NormalisedStats = {};
    for (const [key, [mean, sd]] of Object.entries(this.profile.distributions)) {
      const value = gaussian(rand, mean, sd);
      stats[key] = key === "headshotPct" || key === "accuracy" || key === "kd"
        ? Number(value.toFixed(3))
        : Math.round(value);
    }
    if (typeof stats.kills === "number" && typeof stats.deaths === "number") {
      stats.kd = stats.deaths === 0 ? stats.kills : Number((stats.kills / stats.deaths).toFixed(3));
    }

    const won = rand() < this.profile.winRate;
    const placement = this.profile.hasPlacement
      ? won
        ? 1
        : Math.max(2, Math.round(gaussian(rand, 18, 12)))
      : undefined;
    if (placement !== undefined) stats.placement = Math.min(placement, this.profile.maxPlacement ?? 100);

    const [durMean, durSd] = this.profile.matchDuration;

    return {
      externalMatchId: `${this.key}_${externalId.slice(0, 8)}_${index}`,
      playedAt,
      durationSeconds: Math.round(gaussian(rand, durMean, durSd)),
      mode: this.profile.modes[Math.floor(rand() * this.profile.modes.length)],
      map: this.profile.maps[Math.floor(rand() * this.profile.maps.length)],
      placement: stats.placement,
      won,
      stats,
      raw: { synthetic: true, connector: this.key, index },
    };
  }
}
