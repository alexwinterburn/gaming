"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Select, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

const STATUSES = ["ACTIVE", "PENDING", "RESTRICTED", "SUSPENDED", "CLOSED"];

/**
 * Status change control.
 *
 * The reason field is mandatory and minimum-length enforced on both sides:
 * an unexplained suspension is unusable in a dispute.
 */
export function UserStatusControl({
  userId,
  currentStatus,
}: {
  userId: string;
  currentStatus: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(currentStatus);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      await api.patch("/api/admin/users", { userId, status, reason: reason.trim() });
      setOpen(false);
      setReason("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!open) {
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        Change
      </Button>
    );
  }

  return (
    <div className="w-64 space-y-2 rounded-xl border border-white/[0.08] bg-ink-850 p-3 text-left">
      <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="New status">
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </Select>
      <Textarea
        rows={2}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason (required, min 8 chars)"
      />
      {error && <p className="text-xs text-danger-400">{error}</p>}
      <div className="flex gap-2">
        <Button
          size="sm"
          loading={pending}
          disabled={reason.trim().length < 8 || status === currentStatus}
          onClick={submit}
        >
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
