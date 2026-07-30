"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

/**
 * Generic approve/reject control used across every admin review queue.
 *
 * The note is mandatory on the negative path by design: a rejection with no
 * stated reason is unusable in a dispute and unfair to the player.
 */
export function ReviewAction({
  endpoint,
  payloadKey,
  id,
  approveLabel = "Approve",
  rejectLabel = "Reject",
  approveField = "approved",
  noteField = "note",
  rejectNoteField,
  requireNoteOnApprove = false,
  minNoteLength = 8,
  extra,
}: {
  endpoint: string;
  payloadKey: string;
  id: string;
  approveLabel?: string;
  rejectLabel?: string;
  approveField?: string;
  noteField?: string;
  rejectNoteField?: string;
  requireNoteOnApprove?: boolean;
  minNoteLength?: number;
  extra?: Record<string, unknown>;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const noteRequired = mode === "reject" || requireNoteOnApprove;
  const noteOk = !noteRequired || note.trim().length >= minNoteLength;

  async function submit(approved: boolean) {
    setPending(true);
    setError(null);
    try {
      const field = approved || !rejectNoteField ? noteField : rejectNoteField;
      await api.post(endpoint, {
        [payloadKey]: id,
        [approveField]: approved,
        [field]: note.trim() || undefined,
        ...extra,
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
          {approveLabel}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setMode("reject")}>
          {rejectLabel}
        </Button>
        {error && (
          <p className="w-full text-xs text-danger-400" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
      <Textarea
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={
          mode === "reject"
            ? "Why is this being rejected? The player sees this."
            : "Review note (kept on the audit record)."
        }
        hint={
          noteRequired
            ? `Minimum ${minNoteLength} characters — ${note.trim().length}/${minNoteLength}`
            : "Optional."
        }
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
          disabled={!noteOk}
          onClick={() => submit(mode === "approve")}
        >
          Confirm {mode === "approve" ? approveLabel.toLowerCase() : rejectLabel.toLowerCase()}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setMode("idle")}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Three-way resolution control for fraud flags. */
export function FraudAction({ flagId }: { flagId: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<"CONFIRMED" | "DISMISSED" | "INVESTIGATING" | null>(null);
  const [resolution, setResolution] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!status) return;
    setPending(true);
    setError(null);
    try {
      await api.post("/api/admin/fraud", { flagId, status, resolution: resolution.trim() });
      setStatus(null);
      setResolution("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!status) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="danger" onClick={() => setStatus("CONFIRMED")}>
          Confirm abuse
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setStatus("INVESTIGATING")}>
          Investigating
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setStatus("DISMISSED")}>
          Dismiss
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
      {status === "CONFIRMED" && (
        <Alert tone="danger" title="This restricts the account">
          Confirming sets the account to RESTRICTED and freezes the wallet pending investigation.
        </Alert>
      )}
      <Textarea
        rows={3}
        value={resolution}
        onChange={(e) => setResolution(e.target.value)}
        placeholder="What did you find, and what did you do about it?"
        hint={`Minimum 8 characters — ${resolution.trim().length}/8`}
      />
      {error && (
        <Alert tone="danger" title="Couldn't submit">
          {error}
        </Alert>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={status === "CONFIRMED" ? "danger" : "primary"}
          loading={pending}
          disabled={resolution.trim().length < 8}
          onClick={submit}
        >
          Mark {status.toLowerCase()}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setStatus(null)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
