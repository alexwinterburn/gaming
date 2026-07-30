"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Alert, Button, Input } from "@/components/ui";
import { api, ApiError, errorMessage } from "@/lib/client/api";

export function LoginForm({ next }: { next?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});

    const form = new FormData(event.currentTarget);
    try {
      const result = await api.post<{ redirect: string }>("/api/auth/login", {
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      });
      router.push(next || result.redirect || "/app/dashboard");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="surface-raised p-6 sm:p-8">
      <h1 className="text-2xl font-bold tracking-tight text-white">Welcome back</h1>
      <p className="mt-1.5 text-sm text-muted">Pick up where you left off.</p>

      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <Input
          name="email"
          type="email"
          label="Email"
          autoComplete="email"
          placeholder="you@example.com"
          error={fieldErrors.email}
          required
        />
        <Input
          name="password"
          type="password"
          label="Password"
          autoComplete="current-password"
          error={fieldErrors.password}
          required
        />

        {error && (
          <Alert tone="danger" title="Couldn't sign you in">
            {error}
          </Alert>
        )}

        <Button type="submit" loading={pending} fullWidth size="lg">
          Log in
        </Button>
      </form>

      <div className="mt-6 space-y-2">
        <p className="label">Or continue with</p>
        <div className="grid grid-cols-3 gap-2">
          {["Google", "Discord", "Apple"].map((provider) => (
            <button
              key={provider}
              type="button"
              disabled
              title="Social sign-in is not enabled in this build"
              className="rounded-xl border border-white/[0.07] bg-white/[0.02] py-2.5 text-xs font-medium text-muted-soft"
            >
              {provider}
            </button>
          ))}
        </div>
      </div>

      <p className="mt-6 text-center text-sm text-muted">
        New to Podium?{" "}
        <Link href="/signup" className="font-medium text-volt-300 hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}
