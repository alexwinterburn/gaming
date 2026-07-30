"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Input, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { formatMoney } from "@/lib/money";

/**
 * Manual balance adjustment.
 *
 * The most abuse-prone operation in the product, so the UI works against the
 * operator a little on purpose: the amount is previewed in words, the reason is
 * mandatory, and there is an explicit confirm step before anything posts.
 */
export function AdjustBalance() {
  const router = useRouter();
  const [userId, setUserId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const cents = amount ? Math.round(Number.parseFloat(amount) * 100) : 0;
  const valid =
    userId.trim().length > 10 &&
    Number.isFinite(cents) &&
    cents !== 0 &&
    reason.trim().length >= 8;

  async function submit() {
    setPending(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await api.post<{ transactionId: string; amountCents: number }>(
        "/api/admin/wallets",
        { userId: userId.trim(), amountCents: cents, reason: reason.trim() },
      );
      setSuccess(
        `Posted ${formatMoney(BigInt(result.amountCents))} — transaction ${result.transactionId}.`,
      );
      setUserId("");
      setAmount("");
      setReason("");
      setConfirming(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="p-5">
      <Alert tone="prize" title="This moves real money">
        Adjustments post directly to a player&apos;s available balance and are permanently recorded
        in the audit log against your account.
      </Alert>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Input
          label="User ID"
          value={userId}
          onChange={(e) => {
            setUserId(e.target.value);
            setConfirming(false);
          }}
          placeholder="cuid from the users table"
        />
        <Input
          label="Amount"
          type="number"
          step="0.01"
          prefix="$"
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setConfirming(false);
          }}
          placeholder="Negative to debit"
          hint="Use a negative amount to remove funds."
        />
      </div>

      <div className="mt-4">
        <Textarea
          label="Reason"
          rows={2}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setConfirming(false);
          }}
          placeholder="Goodwill credit for challenge #… settled late"
          hint={`Minimum 8 characters — ${reason.trim().length}/8`}
        />
      </div>

      {error && (
        <Alert tone="danger" title="Adjustment failed" className="mt-4">
          {error}
        </Alert>
      )}
      {success && (
        <Alert tone="volt" title="Adjustment posted" className="mt-4">
          {success}
        </Alert>
      )}

      <div className="mt-5">
        {confirming ? (
          <div className="space-y-3">
            <Alert tone="danger" title="Confirm">
              {cents > 0 ? "Credit" : "Debit"} {formatMoney(BigInt(Math.abs(cents)))}{" "}
              {cents > 0 ? "to" : "from"} user{" "}
              <span className="font-mono">{userId.trim()}</span>.
            </Alert>
            <div className="flex gap-2">
              <Button variant="danger" loading={pending} onClick={submit}>
                Post adjustment
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button disabled={!valid} onClick={() => setConfirming(true)}>
            Review adjustment
          </Button>
        )}
      </div>
    </Card>
  );
}
