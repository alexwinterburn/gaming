"use client";

import { useState } from "react";
import { Alert, Button, Card, Input, Select, Textarea } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/client/api";

const CATEGORIES = [
  { value: "payments", label: "Payments & withdrawals" },
  { value: "verification", label: "Match verification" },
  { value: "account", label: "Account access" },
  { value: "technical", label: "Technical problem" },
  { value: "partner", label: "Partner program" },
  { value: "general", label: "Something else" },
];

export function SupportTicketForm() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [ticketNumber, setTicketNumber] = useState<number | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});

    const form = new FormData(event.currentTarget);
    try {
      const ticket = await api.post<{ id: string; number: number }>("/api/support/tickets", {
        subject: String(form.get("subject") ?? ""),
        category: String(form.get("category") ?? "general"),
        body: String(form.get("body") ?? ""),
      });
      setTicketNumber(ticket.number);
      event.currentTarget.reset();
    } catch (err) {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (ticketNumber !== null) {
    return (
      <Card className="p-6">
        <Alert tone="volt" title={`Ticket #${ticketNumber} created`}>
          We&apos;ve got it. You&apos;ll get a reply by email and in your notifications — check
          there for updates rather than raising a duplicate.
        </Alert>
        <Button variant="secondary" className="mt-5" onClick={() => setTicketNumber(null)}>
          Raise another
        </Button>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <form onSubmit={onSubmit} className="space-y-4">
        <Input
          name="subject"
          label="Subject"
          placeholder="Withdrawal held for 3 days"
          required
          maxLength={140}
          error={fieldErrors.subject}
        />

        <Select name="category" label="Category" defaultValue="general" error={fieldErrors.category}>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>

        <Textarea
          name="body"
          label="What happened?"
          rows={7}
          required
          minLength={20}
          maxLength={4000}
          placeholder="Include the challenge ID or transaction ID if you have one — it saves a round trip."
          hint="At least 20 characters."
          error={fieldErrors.body}
        />

        {error && (
          <Alert tone="danger" title="Couldn't send that">
            {error}
          </Alert>
        )}

        <Button type="submit" loading={pending} fullWidth size="lg">
          Send ticket
        </Button>
      </form>
    </Card>
  );
}
