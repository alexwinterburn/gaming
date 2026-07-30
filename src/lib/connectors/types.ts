/**
 * Game connector contract.
 *
 * Each supported title is reached through one of these. The mock adapters ship
 * enabled; a live adapter is a drop-in replacement that talks to the publisher
 * API (or a licensed data partner) without any caller changes.
 *
 * Two things every implementation must guarantee:
 *
 *  - `normaliseStats` returns a stable, cross-title stat vocabulary. The skill
 *    engine and challenge objectives are written against that vocabulary, not
 *    against any publisher's payload shape.
 *  - `fetchMatches` is cursor-based and idempotent. Re-running it must not
 *    invent matches, because match rows drive money.
 */

export type LinkMethod = "oauth" | "handle_lookup" | "in_game_code";

export type ConnectorProfile = {
  externalId: string;
  handle: string;
  platform?: string;
  region?: string;
  avatarUrl?: string;
  metadata?: Record<string, unknown>;
};

export type NormalisedStats = {
  kills?: number;
  deaths?: number;
  assists?: number;
  score?: number;
  damage?: number;
  headshotPct?: number;
  accuracy?: number;
  winRate?: number;
  placement?: number;
  survivalSeconds?: number;
  objectives?: number;
  [key: string]: number | undefined;
};

export type ConnectorMatch = {
  externalMatchId: string;
  playedAt: Date;
  durationSeconds: number;
  mode: string;
  map?: string;
  placement?: number;
  won: boolean;
  stats: NormalisedStats;
  raw: Record<string, unknown>;
};

export type LinkStartResult =
  | { kind: "oauth"; authorizeUrl: string; state: string }
  | { kind: "handle_lookup"; profile: ConnectorProfile }
  | { kind: "in_game_code"; code: string; expiresAt: Date; instructions: string };

export type LinkCompleteInput = {
  userId: string;
  /** OAuth code, verification code, or raw handle depending on `linkMethod`. */
  credential: string;
  state?: string;
  platform?: string;
  region?: string;
};

export type LinkCompleteResult = {
  profile: ConnectorProfile;
  accessToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: Date;
};

export type FetchMatchesInput = {
  externalId: string;
  accessToken?: string;
  since?: Date;
  cursor?: string | null;
  limit?: number;
};

export type FetchMatchesResult = {
  matches: ConnectorMatch[];
  nextCursor: string | null;
};

export interface GameConnector {
  readonly key: string;
  readonly publisher: string;
  readonly linkMethod: LinkMethod;
  /** True when this adapter returns synthetic data. */
  readonly mock: boolean;
  /** Stats this title reliably reports; challenge objectives are limited to these. */
  readonly supportedStats: readonly string[];

  /** Whether credentials for a live integration are present. */
  isConfigured(): boolean;

  startLink(params: { userId: string; handle?: string; platform?: string; region?: string }): Promise<LinkStartResult>;
  completeLink(input: LinkCompleteInput): Promise<LinkCompleteResult>;
  fetchProfile(externalId: string, accessToken?: string): Promise<ConnectorProfile | null>;
  fetchMatches(input: FetchMatchesInput): Promise<FetchMatchesResult>;
  normaliseStats(raw: Record<string, unknown>): NormalisedStats;

  /** Verifies an inbound webhook from this publisher/partner, if supported. */
  verifyWebhook?(rawBody: string, signature: string | null): Promise<boolean>;
}
