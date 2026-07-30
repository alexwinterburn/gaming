"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { formatMoney } from "@/lib/money";

type Blocker = { code: string; label: string; detail: string };

/**
 * Entry / exit / submit controls for a challenge.
 *
 * Eligibility failures are shown as a list of named blockers rather than one
 * opaque error, because "you're not eligible" with no reason is the single
 * most common complaint in products like this.
 */
export function ChallengeActions({
  challengeId,
  entryFeeCents,
  prizeCents,
  availableCents,
  entryStatus,
  challengeStatus,
  canLeave,
  hasLinkedAccount,
  gameName,
}: {
  challengeId: string;
  entryFeeCents: number;
  prizeCents: number;
  availableCents: number;
  entryStatus: string | null;
  challengeStatus: string;
  canLeave: boolean;
  hasLinkedAccount: boolean;
  gameName: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<Blocker[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const shortfall = entryFeeCents - availableCents;
  const canAfford = shortfall <= 0;

  async function enter() {
    setPending(true);
    setError(null);
    setBlockers([]);
    try {
      await api.post("/api/challenges/enter", { challengeId });
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "ELIGIBILITY_FAILED") {
        const details = err.details as { blockers?: Blocker[] } | undefined;
        if (details?.blockers?.length) setBlockers(details.blockers);
      }
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function leave() {
    setPending(true);
    setError(null);
    try {
      await api.post("/api/challenges/leave", { challengeId });
      setNotice("You've withdrawn. Your entry fee is back in your available balance.");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function submitResult() {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.post<{ status: string; caseId: string }>(
        "/api/challenges/submit",
        { entryId: challengeId, challengeId },
      );
      setNotice(
        result.status === "AUTO_PASSED"
          ? "Verified automatically. Settlement will follow shortly."
          : "Submitted for verification. Most reviews finish within 24 hours.",
      );
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  // Already resolved — nothing actionable left.
  if (entryStatus && ["WON", "LOST", "VOID", "DISQUALIFIED"].includes(entryStatus)) {
    return null;
  }

  return (
    <Card raised className="p-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="label">Entry fee</p>
          <p className="tnum mt-1 text-2xl font-bold text-white">
            {entryFeeCents === 0 ? "Free" : formatMoney(BigInt(entryFeeCents))}
          </p>
        </div>
        <div className="text-right">
          <p className="label">Prize</p>
          <p className="tnum mt-1 text-2xl font-bold text-volt-300">
            {formatMoney(BigInt(prizeCents))}
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {!entryStatus && (
          <>
            {!hasLinkedAccount && (
              <Alert tone="prize" title={`Link your ${gameName} account first`}>
                We can&apos;t verify results — or set your target — without it.
              </Alert>
            )}

            {hasLinkedAccount && !canAfford && (
              <Alert tone="prize" title="Not enough available balance">
                You need {formatMoney(BigInt(shortfall))} more to enter this challenge.
              </Alert>
            )}

            {blockers.length > 0 && (
              <Alert tone="danger" title="You can't enter this one yet">
                <ul className="mt-2 space-y-1.5">
                  {blockers.map((b) => (
                    <li key={b.code}>
                      <span className="font-medium text-white">{b.label}:</span> {b.detail}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            {error && blockers.length === 0 && (
              <Alert tone="danger" title="Couldn't enter">
                {error}
              </Alert>
            )}

            {!hasLinkedAccount ? (
              <Button fullWidth size="lg" onClick={() => router.push("/app/link-games")}>
                Link {gameName}
              </Button>
            ) : !canAfford ? (
              <Button fullWidth size="lg" onClick={() => router.push("/app/wallet")}>
                Add funds
              </Button>
            ) : (
              <Button
                fullWidth
                size="lg"
                loading={pending}
                disabled={challengeStatus !== "OPEN"}
                onClick={enter}
              >
                {challengeStatus === "OPEN" ? "Enter challenge" : "Entries closed"}
              </Button>
            )}

            {entryFeeCents > 0 && (
              <p className="text-center text-xs text-muted text-pretty">
                Your entry fee is held, not spent. Withdraw before the challenge locks and you get
                every cent back.
              </p>
            )}
          </>
        )}

        {entryStatus === "RESERVED" && (
          <>
            <Alert tone="volt" title="You're in">
              Your target is locked in below. Play a match in a verifiable mode before the window
              closes — we&apos;ll pick the result up automatically.
            </Alert>
            {error && (
              <Alert tone="danger" title="Couldn't withdraw">
                {error}
              </Alert>
            )}
            {canLeave && (
              <Button fullWidth variant="secondary" loading={pending} onClick={leave}>
                Withdraw entry (full refund)
              </Button>
            )}
          </>
        )}

        {entryStatus === "ACTIVE" && (
          <>
            <Alert tone="surge" title="Challenge is live">
              Entries are closed. Play your match — once it appears in your verified history we
              grade it against your target.
            </Alert>
            {error && (
              <Alert tone="danger" title="Couldn't submit">
                {error}
              </Alert>
            )}
            <Button fullWidth loading={pending} onClick={submitResult}>
              Submit my latest match
            </Button>
            <p className="text-center text-xs text-muted">
              Uses the most recent unclaimed match on your linked account.
            </p>
          </>
        )}

        {entryStatus === "SUBMITTED" && (
          <Alert tone="prize" title="Result under review">
            We&apos;re reconciling your match against publisher data. Most reviews finish within 24
            hours and you&apos;ll be notified either way.
          </Alert>
        )}

        {notice && (
          <Alert tone="volt" title="Done">
            {notice}
          </Alert>
        )}
      </div>
    </Card>
  );
}
