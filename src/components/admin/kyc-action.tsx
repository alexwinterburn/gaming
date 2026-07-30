"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

type Decision = "APPROVED" | "REJECTED" | "IN_REVIEW";

export function KycAction({ userId }: { userId: string }) {
  const router = useRouter();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!decision) return;
    setPending(true);
    setError(null);
    try {
      await api.post("/api/admin/kyc", { userId, decision, note: note.trim() });
      setDecision(null);
      setNote("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!decision) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setDecision("APPROVED")}>
          Approve
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setDecision("IN_REVIEW")}>
          Needs more info
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDecision("REJECTED")}>
          Reject
        </Button>
        {error && <p className="w-full text-xs text-danger-400">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
      <Textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={
          decision === "APPROVED"
            ? "Verification note (kept on the audit record)."
            : "What does the player need to do? They see this."
        }
        hint={`Minimum 4 characters — ${note.trim().length}/4`}
      />
      {error && (
        <Alert tone="danger" title="Couldn't submit">
          {error}
        </Alert>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={decision === "REJECTED" ? "danger" : "primary"}
          loading={pending}
          disabled={note.trim().length < 4}
          onClick={submit}
        >
          Mark {decision.replace(/_/g, " ").toLowerCase()}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDecision(null)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
