"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

/** Lifecycle controls for a single challenge in the admin table. */
export function ChallengeActionsAdmin({
  challengeId,
  status,
}: {
  challengeId: string;
  status: string;
}) {
  const router = useRouter();
  const [action, setAction] = useState<"lock" | "cancel" | "settle" | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "lock" | "cancel" | "settle") {
    setPending(true);
    setError(null);
    try {
      await api.patch("/api/admin/challenges", {
        challengeId,
        action: kind,
        reason: reason.trim() || undefined,
      });
      setAction(null);
      setReason("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  const canLock = status === "OPEN";
  const canCancel = ["OPEN", "LOCKED", "AWAITING_VERIFICATION"].includes(status);
  const canSettle = ["LOCKED", "AWAITING_VERIFICATION"].includes(status);

  if (!canLock && !canCancel && !canSettle) {
    return <span className="text-xs text-muted-soft">—</span>;
  }

  if (action === "cancel") {
    return (
      <div className="w-64 space-y-2 rounded-xl border border-white/[0.08] bg-ink-850 p-3 text-left">
        <Alert tone="danger" title="Refunds every entry">
          All outstanding entry fees are returned in full.
        </Alert>
        <Textarea
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason (min 8 chars)"
        />
        {error && <p className="text-xs text-danger-400">{error}</p>}
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="danger"
            loading={pending}
            disabled={reason.trim().length < 8}
            onClick={() => run("cancel")}
          >
            Cancel &amp; refund
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAction(null)}>
            Back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {canLock && (
        <Button size="sm" variant="ghost" loading={pending} onClick={() => run("lock")}>
          Lock
        </Button>
      )}
      {canSettle && (
        <Button size="sm" variant="secondary" loading={pending} onClick={() => run("settle")}>
          Settle
        </Button>
      )}
      {canCancel && (
        <Button size="sm" variant="ghost" onClick={() => setAction("cancel")}>
          Cancel
        </Button>
      )}
      {error && <p className="w-full text-right text-xs text-danger-400">{error}</p>}
    </div>
  );
}
