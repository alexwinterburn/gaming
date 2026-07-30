"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Input, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

export function PartnerAction({ partnerId }: { partnerId: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
  const [revShare, setRevShare] = useState("1000");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(approved: boolean) {
    setPending(true);
    setError(null);
    try {
      await api.post("/api/admin/partners", {
        partnerId,
        approved,
        note: note.trim() || undefined,
        revShareBps: approved ? Number.parseInt(revShare, 10) : undefined,
      });
      setMode("idle");
      setNote("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (mode === "idle") {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setMode("approve")}>
          Approve
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setMode("reject")}>
          Reject
        </Button>
        {error && <p className="w-full text-xs text-danger-400">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
      {mode === "approve" && (
        <Input
          label="Revenue share"
          type="number"
          min="0"
          max="5000"
          suffix="bps"
          value={revShare}
          onChange={(e) => setRevShare(e.target.value)}
          hint={`${Number(revShare) / 100}% of platform rake on referred entries`}
        />
      )}
      <Textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={mode === "reject" ? "Why? The applicant sees this." : "Internal note (optional)."}
      />
      {error && (
        <Alert tone="danger" title="Couldn't submit">
          {error}
        </Alert>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={mode === "reject" ? "danger" : "primary"}
          loading={pending}
          onClick={() => submit(mode === "approve")}
        >
          Confirm {mode}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setMode("idle")}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
