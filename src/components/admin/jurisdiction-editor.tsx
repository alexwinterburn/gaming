"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Checkbox, Input, Select, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { SUPPORTED_COUNTRIES, regionsFor } from "@/lib/compliance/rules";

/**
 * Jurisdiction rule editor.
 *
 * This is the compliance escape hatch: counsel can close a market, raise a
 * minimum age or switch off paid entry here without waiting for a deploy.
 */
export function JurisdictionEditor() {
  const router = useRouter();
  const [form, setForm] = useState({
    countryCode: "GB",
    regionCode: "",
    allowed: true,
    minAge: "18",
    paidPlayAllowed: true,
    kycRequiredForPlay: false,
    kycThreshold: "250",
    maxDailyEntry: "500",
    note: "",
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const regions = regionsFor(form.countryCode);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.put("/api/admin/settings", {
        countryCode: form.countryCode,
        regionCode: form.regionCode || undefined,
        allowed: form.allowed,
        minAge: Number.parseInt(form.minAge, 10),
        paidPlayAllowed: form.paidPlayAllowed,
        kycRequiredForPlay: form.kycRequiredForPlay,
        kycThresholdCents: Math.round(Number.parseFloat(form.kycThreshold) * 100),
        maxDailyEntryCents: Math.round(Number.parseFloat(form.maxDailyEntry) * 100),
        note: form.note.trim() || undefined,
      });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="p-5">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Country"
            value={form.countryCode}
            onChange={(e) => {
              set("countryCode", e.target.value);
              set("regionCode", "");
            }}
          >
            {SUPPORTED_COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.flag} {c.name}
              </option>
            ))}
          </Select>

          {regions.length > 0 && (
            <Select
              label="Region (optional)"
              value={form.regionCode}
              onChange={(e) => set("regionCode", e.target.value)}
              hint="Leave blank to apply country-wide."
            >
              <option value="">Whole country</option>
              {regions.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </Select>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="Minimum age"
            type="number"
            min="16"
            max="25"
            value={form.minAge}
            onChange={(e) => set("minAge", e.target.value)}
          />
          <Input
            label="KYC threshold"
            type="number"
            min="0"
            prefix="$"
            value={form.kycThreshold}
            onChange={(e) => set("kycThreshold", e.target.value)}
            hint="Cumulative withdrawals."
          />
          <Input
            label="Daily entry cap"
            type="number"
            min="0"
            prefix="$"
            value={form.maxDailyEntry}
            onChange={(e) => set("maxDailyEntry", e.target.value)}
          />
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          <Checkbox
            checked={form.allowed}
            onChange={(e) => set("allowed", e.target.checked)}
            label="Market open"
            description="Uncheck to close entirely."
          />
          <Checkbox
            checked={form.paidPlayAllowed}
            onChange={(e) => set("paidPlayAllowed", e.target.checked)}
            label="Paid entry allowed"
            description="Uncheck for free play only."
          />
          <Checkbox
            checked={form.kycRequiredForPlay}
            onChange={(e) => set("kycRequiredForPlay", e.target.checked)}
            label="KYC before paid entry"
            description="Ignores the threshold."
          />
        </div>

        <Textarea
          label="Note"
          rows={2}
          value={form.note}
          onChange={(e) => set("note", e.target.value)}
          placeholder="Shown to players when the market is closed or paid entry is disabled."
        />

        {error && (
          <Alert tone="danger" title="Couldn't save">
            {error}
          </Alert>
        )}
        {saved && (
          <Alert tone="volt" title="Rule saved">
            The new rule applies to the next eligibility check — no deploy needed.
          </Alert>
        )}

        <Button type="submit" loading={pending}>
          Save rule
        </Button>
      </form>
    </Card>
  );
}
