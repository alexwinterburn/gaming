"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";

export function UserSearch({ defaultQuery }: { defaultQuery: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(defaultQuery);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    router.push(query.trim() ? `/admin/users?q=${encodeURIComponent(query.trim())}` : "/admin/users");
  }

  return (
    <form onSubmit={submit} className="flex gap-2">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Email, display name, or user ID"
        aria-label="Search users"
      />
      <Button type="submit" variant="secondary" className="shrink-0">
        Search
      </Button>
    </form>
  );
}
