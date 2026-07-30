"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Checkbox, Input, Select, Textarea } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/client/api";

export function ProfileForm({
  profile,
  games,
}: {
  profile: {
    displayName: string;
    bio: string;
    city: string;
    avatarUrl: string;
    marketingOptIn: boolean;
    pushOptIn: boolean;
    preferredGameId: string;
  };
  games: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [form, setForm] = useState(profile);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      await api.patch("/api/profile", {
        displayName: form.displayName,
        bio: form.bio || undefined,
        city: form.city || undefined,
        avatarUrl: form.avatarUrl || "",
        marketingOptIn: form.marketingOptIn,
        pushOptIn: form.pushOptIn,
        preferredGameId: form.preferredGameId || "",
      });
      setSaved(true);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="p-5">
      <form onSubmit={save} className="space-y-4">
        <Input
          label="Display name"
          value={form.displayName}
          onChange={(e) => set("displayName", e.target.value)}
          error={fieldErrors.displayName}
          hint="Shown on leaderboards and challenge standings."
        />

        <Textarea
          label="Bio"
          rows={3}
          maxLength={280}
          value={form.bio}
          onChange={(e) => set("bio", e.target.value)}
          error={fieldErrors.bio}
          hint={`${form.bio.length}/280`}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="City"
            value={form.city}
            onChange={(e) => set("city", e.target.value)}
            error={fieldErrors.city}
          />
          <Select
            label="Main game"
            value={form.preferredGameId}
            onChange={(e) => set("preferredGameId", e.target.value)}
          >
            <option value="">No preference</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        </div>

        <Input
          label="Avatar URL"
          type="url"
          placeholder="https://…"
          value={form.avatarUrl}
          onChange={(e) => set("avatarUrl", e.target.value)}
          error={fieldErrors.avatarUrl}
        />

        <div className="space-y-2 pt-2">
          <Checkbox
            checked={form.pushOptIn}
            onChange={(e) => set("pushOptIn", e.target.checked)}
            label="Push notifications"
            description="Match started, result verified, prize credited."
          />
          <Checkbox
            checked={form.marketingOptIn}
            onChange={(e) => set("marketingOptIn", e.target.checked)}
            label="Product and promo emails"
            description="New titles and challenge drops. Never sent if you've set a play limit."
          />
        </div>

        {error && (
          <Alert tone="danger" title="Couldn't save">
            {error}
          </Alert>
        )}
        {saved && (
          <Alert tone="volt" title="Saved">
            Your profile has been updated.
          </Alert>
        )}

        <Button type="submit" loading={pending}>
          Save changes
        </Button>
      </form>
    </Card>
  );
}
