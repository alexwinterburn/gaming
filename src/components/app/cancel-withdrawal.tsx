"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

export function CancelWithdrawalButton({ withdrawalId }: { withdrawalId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setPending(true);
    setError(null);
    try {
      await api.post(`/api/wallet/withdraw/${withdrawalId}/cancel`);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
      setConfirming(false);
    }
  }

  return (
    <div>
      {error && (
        <Alert tone="danger" title="Couldn't cancel" className="mb-3">
          {error}
        </Alert>
      )}

      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" size="sm" loading={pending} onClick={cancel}>
            Yes, cancel and return funds
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
            Keep it
          </Button>
        </div>
      ) : (
        <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
          Cancel request
        </Button>
      )}
    </div>
  );
}
