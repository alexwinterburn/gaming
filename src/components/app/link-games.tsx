"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Badge, Button, Card, Input, Select, StatusBadge } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { formatRelative } from "@/lib/utils";

export type LinkableGame = {
  id: string;
  slug: string;
  name: string;
  publisher: string;
  accentHex: string;
  shortDesc: string;
  connector: string;
  isBeta: boolean;
  platforms: string[];
  linked: {
    id: string;
    handle: string;
    status: string;
    platform: string | null;
    region: string | null;
    lastSyncedAt: string | null;
    matchesRated: number;
    rating: number | null;
  } | null;
};

const LINK_METHOD_LABEL: Record<string, string> = {
  oauth: "Publisher sign-in",
  handle_lookup: "Verify by handle",
  in_game_code: "In-game code",
};

/**
 * Game linking.
 *
 * The three link methods present differently but resolve to the same two-step
 * connector contract (start, then complete), so adding a title never changes
 * this component.
 */
export function LinkGames({ games }: { games: LinkableGame[] }) {
  const router = useRouter();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<{ gameId: string; message: string } | null>(null);
  const [success, setSuccess] = useState<{ gameId: string; message: string } | null>(null);
  const [handle, setHandle] = useState("");
  const [platform, setPlatform] = useState("pc");
  const [linkMethod, setLinkMethod] = useState<Record<string, string>>({});
  const [instructions, setInstructions] = useState<Record<string, string>>({});

  async function begin(game: LinkableGame) {
    setActiveId(game.id);
    setError(null);
    setSuccess(null);
    setHandle("");
    setPending(game.id);
    try {
      const started = await api.post<{
        linkMethod: string;
        result: { kind: string; code?: string; instructions?: string; profile?: { handle: string } };
      }>("/api/games/link/start", { gameId: game.id });

      setLinkMethod((m) => ({ ...m, [game.id]: started.linkMethod }));
      if (started.result.instructions) {
        setInstructions((i) => ({ ...i, [game.id]: started.result.instructions! }));
      }
      if (started.result.code) {
        setHandle(started.result.code);
      }
    } catch (err) {
      setError({ gameId: game.id, message: errorMessage(err) });
    } finally {
      setPending(null);
    }
  }

  async function complete(game: LinkableGame) {
    setPending(game.id);
    setError(null);
    try {
      const result = await api.post<{ synced: number; rated: number; account: { handle: string } }>(
        "/api/games/link/complete",
        { gameId: game.id, credential: handle.trim(), platform },
      );
      setSuccess({
        gameId: game.id,
        message: `Linked ${result.account.handle}. Imported ${result.synced} match${result.synced === 1 ? "" : "es"} and rated ${result.rated}.`,
      });
      setActiveId(null);
      router.refresh();
    } catch (err) {
      setError({ gameId: game.id, message: errorMessage(err) });
    } finally {
      setPending(null);
    }
  }

  async function unlink(game: LinkableGame) {
    if (!game.linked) return;
    setPending(game.id);
    setError(null);
    try {
      await api.delete(`/api/games/link/${game.linked.id}`);
      router.refresh();
    } catch (err) {
      setError({ gameId: game.id, message: errorMessage(err) });
    } finally {
      setPending(null);
    }
  }

  async function sync(game: LinkableGame) {
    if (!game.linked) return;
    setPending(game.id);
    setError(null);
    setSuccess(null);
    try {
      const result = await api.post<{ imported: number; rated: number }>(
        `/api/games/link/${game.linked.id}/sync`,
      );
      setSuccess({
        gameId: game.id,
        message:
          result.imported === 0
            ? "You're up to date — no new matches since the last sync."
            : `Imported ${result.imported} new match${result.imported === 1 ? "" : "es"} and rated ${result.rated}.`,
      });
      router.refresh();
    } catch (err) {
      setError({ gameId: game.id, message: errorMessage(err) });
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-4">
      {games.map((game) => {
        const isOpen = activeId === game.id;
        const method = linkMethod[game.id];
        const isLinked = game.linked?.status === "LINKED";

        return (
          <Card key={game.id} className="relative overflow-hidden p-5">
            <div
              className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full opacity-[0.15] blur-3xl"
              style={{ backgroundColor: game.accentHex }}
              aria-hidden
            />

            <div className="relative flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: game.accentHex }} />
                  <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
                    {game.publisher}
                  </span>
                  {game.isBeta && <Badge tone="surge">Beta</Badge>}
                </div>
                <h3 className="mt-1.5 text-lg font-bold text-white">{game.name}</h3>

                {isLinked && game.linked ? (
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="font-mono text-white/85">{game.linked.handle}</span>
                    <StatusBadge status={game.linked.status} />
                    {game.linked.rating !== null && (
                      <span className="tnum text-muted">
                        Rating <span className="font-bold text-white">{game.linked.rating}</span>
                      </span>
                    )}
                    <span className="text-muted">
                      {game.linked.matchesRated} matches rated
                    </span>
                    {game.linked.lastSyncedAt && (
                      <span className="text-muted-soft">
                        Synced {formatRelative(game.linked.lastSyncedAt)}
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-muted text-pretty">{game.shortDesc}</p>
                )}
              </div>

              <div className="flex shrink-0 gap-2">
                {isLinked ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={pending === game.id}
                      onClick={() => sync(game)}
                    >
                      Sync matches
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={pending === game.id}
                      onClick={() => unlink(game)}
                    >
                      Unlink
                    </Button>
                  </>
                ) : isOpen ? (
                  <Button size="sm" variant="ghost" onClick={() => setActiveId(null)}>
                    Cancel
                  </Button>
                ) : (
                  <Button size="sm" loading={pending === game.id} onClick={() => begin(game)}>
                    Link account
                  </Button>
                )}
              </div>
            </div>

            {isOpen && !isLinked && (
              <div className="relative mt-5 space-y-3 border-t border-white/[0.06] pt-5">
                <div className="flex items-center gap-2">
                  <Badge tone="muted">{LINK_METHOD_LABEL[method] ?? "Connect"}</Badge>
                </div>

                {instructions[game.id] && (
                  <Alert tone="surge" title="Verification code">
                    {instructions[game.id]}
                  </Alert>
                )}

                <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                  <Input
                    label={method === "in_game_code" ? "Your code" : `${game.name} handle`}
                    placeholder={method === "in_game_code" ? "PDM-XXXXXX" : "e.g. Nova#EUW"}
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    hint={
                      method === "oauth"
                        ? "Publisher OAuth is stubbed in this build — enter your handle to complete the link."
                        : undefined
                    }
                  />
                  {game.platforms.length > 1 && (
                    <Select
                      label="Platform"
                      value={platform}
                      onChange={(e) => setPlatform(e.target.value)}
                    >
                      {game.platforms.map((p) => (
                        <option key={p} value={p}>
                          {p.toUpperCase()}
                        </option>
                      ))}
                    </Select>
                  )}
                </div>

                <Button
                  loading={pending === game.id}
                  disabled={handle.trim().length < 2}
                  onClick={() => complete(game)}
                >
                  Verify and link
                </Button>

                <p className="text-xs text-muted text-pretty">
                  We request read-only access to match history. We can&apos;t play, spend, or change
                  anything on your game account, and you can unlink at any time.
                </p>
              </div>
            )}

            {error?.gameId === game.id && (
              <Alert tone="danger" title="Couldn't do that" className="relative mt-4">
                {error.message}
              </Alert>
            )}
            {success?.gameId === game.id && (
              <Alert tone="volt" title="Done" className="relative mt-4">
                {success.message}
              </Alert>
            )}
          </Card>
        );
      })}
    </div>
  );
}
