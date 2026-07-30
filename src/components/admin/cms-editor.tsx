"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, Checkbox, Input, Select, Textarea } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";

type Block = { key: string; title: string; body: string; published: boolean; version: number };

export function CmsEditor({ blocks }: { blocks: Block[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState("");
  const [form, setForm] = useState({ key: "", title: "", body: "", published: true });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  function load(key: string) {
    setSelected(key);
    setSaved(null);
    const block = blocks.find((b) => b.key === key);
    setForm(
      block
        ? { key: block.key, title: block.title, body: block.body, published: block.published }
        : { key: "", title: "", body: "", published: true },
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await api.put<{ block: { key: string; version: number } }>("/api/admin/cms", {
        key: form.key.trim(),
        title: form.title,
        body: form.body,
        published: form.published,
      });
      setSaved(`Saved "${result.block.key}" as v${result.block.version}.`);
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
        <Select
          label="Edit existing"
          value={selected}
          onChange={(e) => load(e.target.value)}
        >
          <option value="">Create a new block</option>
          {blocks.map((b) => (
            <option key={b.key} value={b.key}>
              {b.key} — {b.title}
            </option>
          ))}
        </Select>

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Key"
            value={form.key}
            onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))}
            placeholder="home.hero.subtitle"
            hint="Stable identifier referenced from the code."
            disabled={Boolean(selected)}
          />
          <Input
            label="Title"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          />
        </div>

        <Textarea
          label="Body"
          rows={6}
          value={form.body}
          onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
        />

        <Checkbox
          checked={form.published}
          onChange={(e) => setForm((f) => ({ ...f, published: e.target.checked }))}
          label="Published"
          description="Unpublished blocks are hidden from the public site."
        />

        {error && (
          <Alert tone="danger" title="Couldn't save">
            {error}
          </Alert>
        )}
        {saved && (
          <Alert tone="volt" title="Saved">
            {saved}
          </Alert>
        )}

        <Button
          type="submit"
          loading={pending}
          disabled={form.key.trim().length < 2 || form.title.length < 2 || form.body.length < 2}
        >
          Save block
        </Button>
      </form>
    </Card>
  );
}
