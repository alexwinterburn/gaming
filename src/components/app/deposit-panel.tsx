"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Input } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

const PRESETS = [1000, 2500, 5000, 10000];

/**
 * Wallet top-up.
 *
 * In sandbox mode the provider is the in-process mock, so the intent is created
 * and confirmed in one flow. With a live PSP the confirm step is replaced by
 * that provider's client-side element and a webhook completes the deposit —
 * the API surface this calls stays the same either way.
 */
export function DepositPanel({ sandbox }: { sandbox: boolean }) {
  const router = useRouter();
  const [amount, setAmount] = useState(2500);
  const [custom, setCustom] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const effective = custom ? Math.round(Number.parseFloat(custom) * 100) : amount;
  const valid = Number.isFinite(effective) && effective >= 500 && effective <= 500_000;

  async function deposit() {
    setPending(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await api.post<{ status: string; amountCents: number }>(
        "/api/wallet/deposit",
        { amountCents: effective },
      );
      if (result.status === "succeeded") {
        setSuccess(`${formatMoney(BigInt(result.amountCents))} added to your wallet.`);
        setCustom("");
        router.refresh();
      } else {
        setError("The payment didn't go through. No funds were taken — try again.");
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="p-5">
      <h2 className="text-base font-bold text-white">Add funds</h2>
      <p className="mt-1 text-sm text-muted">No top-up fee. Minimum $5.</p>

      <div className="mt-5 grid grid-cols-4 gap-2">
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              setAmount(preset);
              setCustom("");
            }}
            className={cn(
              "tnum rounded-xl border py-3 text-sm font-bold transition-colors",
              !custom && amount === preset
                ? "border-volt-400/50 bg-volt-400/10 text-volt-300"
                : "border-white/[0.08] bg-white/[0.02] text-white/70 hover:border-white/20",
            )}
          >
            {formatMoney(BigInt(preset))}
          </button>
        ))}
      </div>

      <div className="mt-3">
        <Input
          type="number"
          inputMode="decimal"
          step="0.01"
          min="5"
          max="5000"
          placeholder="Other amount"
          prefix="$"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
      </div>

      {error && (
        <Alert tone="danger" title="Couldn't add funds" className="mt-4">
          {error}
        </Alert>
      )}
      {success && (
        <Alert tone="volt" title="Funds added" className="mt-4">
          {success}
        </Alert>
      )}

      <Button
        fullWidth
        size="lg"
        className="mt-4"
        loading={pending}
        disabled={!valid}
        onClick={deposit}
      >
        Add {valid ? formatMoney(BigInt(effective)) : "funds"}
      </Button>

      {sandbox && (
        <p className="mt-3 rounded-lg bg-white/[0.03] p-2.5 text-xs text-muted text-pretty">
          Sandbox mode: payments run against an in-process mock provider. No real card is charged,
          and roughly 4% of attempts deliberately fail so the failure path stays exercised.
        </p>
      )}
    </Card>
  );
}
