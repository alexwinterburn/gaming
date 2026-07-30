"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Input, Select, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

export function PromoEditor() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    code: "",
    name: "",
    type: "DEPOSIT_MATCH",
    description: "",
    value: "10",
    valueBps: "0",
    maxRedemptions: "0",
    perUserLimit: "1",
    status: "DRAFT",
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.post("/api/admin/promos", {
        code: form.code.trim().toUpperCase(),
        name: form.name,
        type: form.type,
        description: form.description,
        valueCents: Math.round(Number.parseFloat(form.value || "0") * 100),
        valueBps: Number.parseInt(form.valueBps, 10),
        maxRedemptions: Number.parseInt(form.maxRedemptions, 10),
        perUserLimit: Number.parseInt(form.perUserLimit, 10),
        status: form.status,
      });
      setSaved(`Promotion ${form.code.toUpperCase()} saved.`);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!open) {
    return (
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-white">New promotion</h3>
            <p className="mt-1 text-sm text-muted">
              Promotions start as drafts — nothing is live until you set the status to active.
            </p>
          </div>
          <Button onClick={() => setOpen(true)}>Create promotion</Button>
        </div>
        {saved && (
          <Alert tone="volt" title="Saved" className="mt-4">
            {saved}
          </Alert>
        )}
      </Card>
    );
  }

  return (
    <Card className="p-5">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Code"
            value={form.code}
            onChange={(e) => set("code", e.target.value.toUpperCase())}
            placeholder="FIRSTDROP"
          />
          <Input label="Name" value={form.name} onChange={(e) => set("name", e.target.value)} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Type" value={form.type} onChange={(e) => set("type", e.target.value)}>
            <option value="DEPOSIT_MATCH">Deposit match</option>
            <option value="FREE_ENTRY">Free entry</option>
            <option value="RAKE_FREE">Rake free</option>
            <option value="REFERRAL_BONUS">Referral bonus</option>
          </Select>
          <Select label="Status" value={form.status} onChange={(e) => set("status", e.target.value)}>
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
            <option value="ENDED">Ended</option>
          </Select>
        </div>

        <Textarea
          label="Description"
          rows={2}
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
          placeholder="What the player gets, in their words."
        />

        <div className="grid gap-4 sm:grid-cols-4">
          <Input
            label="Fixed value"
            type="number"
            step="1"
            min="0"
            prefix="$"
            value={form.value}
            onChange={(e) => set("value", e.target.value)}
          />
          <Input
            label="Percentage"
            type="number"
            min="0"
            max="10000"
            suffix="bps"
            value={form.valueBps}
            onChange={(e) => set("valueBps", e.target.value)}
            hint={`${Number(form.valueBps) / 100}%`}
          />
          <Input
            label="Max redemptions"
            type="number"
            min="0"
            value={form.maxRedemptions}
            onChange={(e) => set("maxRedemptions", e.target.value)}
            hint="0 = unlimited"
          />
          <Input
            label="Per user"
            type="number"
            min="1"
            value={form.perUserLimit}
            onChange={(e) => set("perUserLimit", e.target.value)}
          />
        </div>

        {error && (
          <Alert tone="danger" title="Couldn't save">
            {error}
          </Alert>
        )}

        <div className="flex gap-3">
          <Button type="submit" loading={pending} disabled={form.code.length < 3 || form.name.length < 3}>
            Save promotion
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
