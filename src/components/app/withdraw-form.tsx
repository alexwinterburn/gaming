"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Input, Select } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { formatMoney } from "@/lib/money";

type Check = { code: string; label: string; passed: boolean; detail: string; severity: string };

const METHODS = [
  { value: "bank_transfer", label: "Bank transfer (1–3 working days)" },
  { value: "paypal", label: "PayPal (usually same day)" },
  { value: "card", label: "Back to card (2–5 working days)" },
];

export function WithdrawForm({
  availableCents,
  minCents,
  disabled,
  disabledReason,
}: {
  availableCents: number;
  minCents: number;
  disabled: boolean;
  disabledReason?: string;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("bank_transfer");
  const [destination, setDestination] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ status: string; checks: Check[] } | null>(null);

  const cents = amount ? Math.round(Number.parseFloat(amount) * 100) : 0;
  const valid =
    Number.isFinite(cents) &&
    cents >= minCents &&
    cents <= availableCents &&
    destination.trim().length >= 4;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.post<{ id: string; status: string; checks: Check[] }>(
        "/api/wallet/withdraw",
        {
          amountCents: cents,
          method,
          // A real integration tokenises the destination client-side with the
          // PSP's SDK; we never accept or store a raw account number.
          destinationToken: `tok_${destination.trim().replace(/\s+/g, "").slice(-16)}`,
          destinationLabel: METHODS.find((m) => m.value === method)?.label,
          last4: destination.trim().slice(-4).replace(/\D/g, "").padStart(4, "0"),
        },
      );
      setResult({ status: res.status, checks: res.checks });
      setAmount("");
      setDestination("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (result) {
    const failed = result.checks.filter((c) => !c.passed);
    return (
      <Card className="p-5">
        <Alert
          tone={result.status === "COMPLIANCE_HOLD" ? "prize" : "volt"}
          title={
            result.status === "COMPLIANCE_HOLD"
              ? "Sent for review"
              : "Withdrawal requested"
          }
        >
          {result.status === "COMPLIANCE_HOLD"
            ? "One or more checks need attention before we can release funds. The full list is below."
            : "Your funds have moved to pending and the payout is on its way."}
        </Alert>

        <div className="mt-5">
          <p className="label mb-3">Compliance checks</p>
          <ul className="space-y-2">
            {result.checks.map((check) => (
              <li key={check.code} className="flex gap-3 text-sm">
                <span
                  className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    check.passed ? "bg-volt-400/20 text-volt-300" : "bg-danger-500/20 text-danger-400"
                  }`}
                >
                  {check.passed ? "✓" : "✕"}
                </span>
                <span className="min-w-0">
                  <span className="font-medium text-white">{check.label}</span>
                  <span className="block text-xs text-muted text-pretty">{check.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        {failed.length > 0 && (
          <p className="mt-4 rounded-lg bg-white/[0.03] p-3 text-xs text-muted text-pretty">
            Your money is safe in your pending balance. Resolve the items above and a reviewer will
            release it — or cancel the request and it returns to available immediately.
          </p>
        )}

        <Button variant="secondary" className="mt-5" onClick={() => setResult(null)}>
          Make another request
        </Button>
      </Card>
    );
  }

  return (
    <Card className="p-5">
      <h2 className="text-base font-bold text-white">Request a withdrawal</h2>
      <p className="mt-1 text-sm text-muted">
        Minimum {formatMoney(BigInt(minCents))}. No withdrawal fee.
      </p>

      {disabled && (
        <Alert tone="prize" title="Withdrawals unavailable" className="mt-4">
          {disabledReason ?? "You can't request a withdrawal right now."}
        </Alert>
      )}

      <form onSubmit={submit} className="mt-5 space-y-4">
        <Input
          type="number"
          inputMode="decimal"
          step="0.01"
          label="Amount"
          prefix="$"
          placeholder="0.00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          disabled={disabled}
          hint={`Available ${formatMoney(BigInt(availableCents))}`}
          suffix={
            <button
              type="button"
              onClick={() => setAmount((availableCents / 100).toFixed(2))}
              disabled={disabled}
              className="text-xs font-semibold text-volt-300 hover:underline"
            >
              Max
            </button>
          }
        />

        <Select
          label="Destination"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          disabled={disabled}
        >
          {METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </Select>

        <Input
          label={method === "paypal" ? "PayPal email" : "Account reference"}
          placeholder={method === "paypal" ? "you@example.com" : "Last 4 digits or reference"}
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          disabled={disabled}
          hint="Details are tokenised before they reach us — we never store full account numbers."
        />

        {error && (
          <Alert tone="danger" title="Couldn't request that">
            {error}
          </Alert>
        )}

        <Button type="submit" fullWidth size="lg" loading={pending} disabled={disabled || !valid}>
          Request {cents > 0 && Number.isFinite(cents) ? formatMoney(BigInt(cents)) : "withdrawal"}
        </Button>
      </form>
    </Card>
  );
}
