import { getEnv } from "../env";
import { AppError } from "../errors";
import { MockGameConnector, type StatProfile } from "./mock-connector";
import type { GameConnector } from "./types";

/**
 * Connector registry.
 *
 * `CONNECTOR_MODE=mock` (the default, and the only mode with no third-party
 * credentials) wires every title to a deterministic synthetic adapter.
 * Setting `live` requires a real adapter to be registered for that key —
 * we fail loudly rather than silently serving fake data as if it were real,
 * because fake data settling real money is the worst possible failure mode.
 */

const RIOT_PROFILE: StatProfile = {
  distributions: {
    kills: [17, 6],
    deaths: [14, 4],
    assists: [5, 3],
    score: [4200, 1400],
    damage: [3100, 900],
    headshotPct: [0.24, 0.08],
  },
  modes: ["Competitive", "Unrated", "Swiftplay"],
  maps: ["Ascent", "Haven", "Split", "Lotus", "Sunset", "Icebox"],
  winRate: 0.51,
  matchDuration: [2100, 420],
};

const LOL_PROFILE: StatProfile = {
  distributions: {
    kills: [8, 4],
    deaths: [6, 3],
    assists: [11, 5],
    damage: [24000, 8000],
    objectives: [3, 2],
    score: [520, 180],
  },
  modes: ["Ranked Solo", "Ranked Flex", "Normal Draft"],
  maps: ["Summoner's Rift"],
  winRate: 0.52,
  matchDuration: [1980, 400],
};

const FORTNITE_PROFILE: StatProfile = {
  distributions: {
    kills: [5, 3],
    deaths: [1, 0.4],
    damage: [980, 420],
    survivalSeconds: [820, 340],
    accuracy: [0.31, 0.09],
  },
  modes: ["Solo", "Duos", "Trios", "Zero Build"],
  maps: ["Battle Royale Island"],
  winRate: 0.08,
  matchDuration: [900, 380],
  hasPlacement: true,
  maxPlacement: 100,
};

const WARZONE_PROFILE: StatProfile = {
  distributions: {
    kills: [6, 3.5],
    deaths: [1.4, 0.6],
    damage: [1850, 700],
    survivalSeconds: [1120, 420],
    accuracy: [0.22, 0.07],
  },
  modes: ["Battle Royale", "Resurgence", "Plunder"],
  maps: ["Urzikstan", "Rebirth Island", "Vondel"],
  winRate: 0.06,
  matchDuration: [1500, 500],
  hasPlacement: true,
  maxPlacement: 50,
};

const CS2_PROFILE: StatProfile = {
  distributions: {
    kills: [19, 7],
    deaths: [17, 5],
    assists: [4, 2],
    headshotPct: [0.46, 0.11],
    damage: [2050, 620],
    score: [58, 20],
  },
  modes: ["Premier", "Competitive", "Wingman"],
  maps: ["Mirage", "Inferno", "Nuke", "Anubis", "Ancient", "Dust II"],
  winRate: 0.5,
  matchDuration: [2400, 600],
};

const APEX_PROFILE: StatProfile = {
  distributions: {
    kills: [4, 2.6],
    deaths: [1, 0.3],
    damage: [1240, 560],
    survivalSeconds: [960, 380],
    assists: [2, 1.4],
  },
  modes: ["Trios", "Duos", "Ranked"],
  maps: ["World's Edge", "Storm Point", "Olympus", "Broken Moon"],
  winRate: 0.07,
  matchDuration: [1100, 420],
  hasPlacement: true,
  maxPlacement: 20,
};

/** connector key -> factory. Add a live adapter here to graduate a title. */
const MOCK_FACTORIES: Record<string, () => GameConnector> = {
  riot: () =>
    new MockGameConnector("riot", "Riot Games", "oauth", RIOT_PROFILE, (h) =>
      h.includes("#") ? h : `${h}#EUW`,
    ),
  "riot-lol": () =>
    new MockGameConnector("riot-lol", "Riot Games", "oauth", LOL_PROFILE, (h) =>
      h.includes("#") ? h : `${h}#NA1`,
    ),
  epic: () => new MockGameConnector("epic", "Epic Games", "oauth", FORTNITE_PROFILE),
  activision: () =>
    new MockGameConnector("activision", "Activision", "handle_lookup", WARZONE_PROFILE, (h) =>
      h.includes("#") ? h : `${h}#1234`,
    ),
  steam: () => new MockGameConnector("steam", "Valve", "oauth", CS2_PROFILE),
  ea: () => new MockGameConnector("ea", "Electronic Arts", "in_game_code", APEX_PROFILE),
  battlenet: () =>
    new MockGameConnector("battlenet", "Blizzard", "oauth", WARZONE_PROFILE, (h) =>
      h.includes("#") ? h : `${h}#21534`,
    ),
};

/**
 * Live adapters register here at boot. Empty by shipped default: every entry
 * needs a publisher agreement and a credential rotation story before it lands.
 */
const LIVE_FACTORIES: Record<string, () => GameConnector> = {};

export function registerLiveConnector(key: string, factory: () => GameConnector): void {
  LIVE_FACTORIES[key] = factory;
}

const cache = new Map<string, GameConnector>();

export function getConnector(key: string): GameConnector {
  const cached = cache.get(key);
  if (cached) return cached;

  const mode = getEnv().CONNECTOR_MODE;
  const factory = mode === "live" ? LIVE_FACTORIES[key] : MOCK_FACTORIES[key];

  if (!factory) {
    throw new AppError(
      "CONNECTOR_ERROR",
      mode === "live"
        ? `No live connector is registered for "${key}". Refusing to fall back to synthetic data.`
        : `Unknown game connector "${key}".`,
    );
  }

  const connector = factory();
  cache.set(key, connector);
  return connector;
}

export function listConnectorKeys(): string[] {
  return Object.keys(getEnv().CONNECTOR_MODE === "live" ? LIVE_FACTORIES : MOCK_FACTORIES);
}

export function connectorAvailable(key: string): boolean {
  const mode = getEnv().CONNECTOR_MODE;
  return Boolean(mode === "live" ? LIVE_FACTORIES[key] : MOCK_FACTORIES[key]);
}

/** Test seam. */
export function resetConnectorCache(): void {
  cache.clear();
}
