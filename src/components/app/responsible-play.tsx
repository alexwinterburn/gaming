"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Input, Select } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { formatDate } from "@/lib/utils";

const EXCLUSION_PERIODS = [
  { value: "", label: "Select a period" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "180", label: "6 months" },
  { value: "365", label: "1 year" },
];

export function ResponsiblePlayPanel({
  limits,
  selfExcludedUntil,
}: {
  limits: {
    depositLimitDaily: number | null;
    entryLimitDaily: number | null;
    sessionLimitMinutes: number | null;
  };
  selfExcludedUntil: string | null;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    depositLimitDaily: limits.depositLimitDaily ? String(limits.depositLimitDaily / 100) : "",
    entryLimitDaily: limits.entryLimitDaily ? String(limits.entryLimitDaily / 100) : "",
    sessionLimitMinutes: limits.sessionLimitMinutes ? String(limits.sessionLimitMinutes) : "",
  });
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [excludePeriod, setExcludePeriod] = useState("");
  const [excludeConfirm, setExcludeConfirm] = useState(false);
  const [excludePending, setExcludePending] = useState(false);

  const excluded = selfExcludedUntil && new Date(selfExcludedUntil) > new Date();

  async function saveLimits(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.patch("/api/profile", {
        depositLimitDaily: form.depositLimitDaily
          ? Math.round(Number.parseFloat(form.depositLimitDaily) * 100)
          : 0,
        entryLimitDaily: form.entryLimitDaily
          ? Math.round(Number.parseFloat(form.entryLimitDaily) * 100)
          : 0,
        sessionLimitMinutes: form.sessionLimitMinutes
          ? Number.parseInt(form.sessionLimitMinutes, 10)
          : undefined,
      });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function selfExclude() {
    setExcludePending(true);
    setError(null);
    try {
      await api.post("/api/profile/self-exclude", { days: Number.parseInt(excludePeriod, 10) });
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setExcludePending(false);
      setExcludeConfirm(false);
    }
  }

  if (excluded) {
    return (
      <Card className="p-5">
        <Alert tone="prize" title="Self-exclusion is active">
          Paid play is closed until {formatDate(selfExcludedUntil!)}. This cannot be lifted early,
          by you or by our support team — that&apos;s the point of it. Free play and your wallet
          remain accessible.
        </Alert>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <form onSubmit={saveLimits} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              label="Daily deposit limit"
              type="number"
              min="0"
              step="1"
              prefix="$"
              placeholder="No limit"
              value={form.depositLimitDaily}
              onChange={(e) => {
                setForm((f) => ({ ...f, depositLimitDaily: e.target.value }));
                setSaved(false);
              }}
            />
            <Input
              label="Daily entry limit"
              type="number"
              min="0"
              step="1"
              prefix="$"
              placeholder="No limit"
              value={form.entryLimitDaily}
              onChange={(e) => {
                setForm((f) => ({ ...f, entryLimitDaily: e.target.value }));
                setSaved(false);
              }}
            />
            <Input
              label="Session reminder"
              type="number"
              min="15"
              max="1440"
              step="15"
              suffix="min"
              placeholder="Off"
              value={form.sessionLimitMinutes}
              onChange={(e) => {
                setForm((f) => ({ ...f, sessionLimitMinutes: e.target.value }));
                setSaved(false);
              }}
            />
          </div>

          {error && (
            <Alert tone="danger" title="Couldn't save">
              {error}
            </Alert>
          )}
          {saved && (
            <Alert tone="volt" title="Limits updated">
              Reductions apply immediately. Increases take effect after 24 hours.
            </Alert>
          )}

          <Button type="submit" loading={pending}>
            Save limits
          </Button>
        </form>
      </Card>

      <Card className="p-5">
        <h3 className="text-sm font-bold text-white">Self-exclusion</h3>
        <p className="mt-1.5 text-sm text-muted text-pretty">
          Closes paid play for a fixed period. Irreversible for the duration you pick — support
          cannot lift it early, and no promotional messages are sent while it is active.
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Select
            className="max-w-48"
            value={excludePeriod}
            onChange={(e) => {
              setExcludePeriod(e.target.value);
              setExcludeConfirm(false);
            }}
          >
            {EXCLUSION_PERIODS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>

          {excludeConfirm ? (
            <div className="flex gap-2">
              <Button variant="danger" loading={excludePending} onClick={selfExclude}>
                Confirm — I understand this can&apos;t be undone
              </Button>
              <Button variant="ghost" onClick={() => setExcludeConfirm(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              disabled={!excludePeriod}
              onClick={() => setExcludeConfirm(true)}
            >
              Self-exclude
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
