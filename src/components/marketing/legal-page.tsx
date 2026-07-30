import Link from "next/link";
import { Alert, Badge } from "@/components/ui";

/**
 * Shared shell for legal documents.
 *
 * The disclaimer is deliberately non-optional: these documents are structural
 * templates that show what the platform actually does, and they must not be
 * mistaken for counsel-reviewed policy.
 */
export function LegalPage({
  title,
  version,
  updated,
  summary,
  children,
}: {
  title: string;
  version: string;
  updated: string;
  summary: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <Badge tone="muted">Version {version}</Badge>
      <h1 className="mt-5 text-4xl font-extrabold tracking-tight text-white text-balance">{title}</h1>
      <p className="mt-2 text-sm text-muted">Last updated {updated}</p>
      <p className="mt-5 text-lg text-white/70 text-pretty">{summary}</p>

      <Alert tone="prize" title="Template document" className="mt-8">
        This document describes how the platform is built and what it does. It is a structural
        template, not legal advice, and must be reviewed and adapted by qualified counsel for each
        market before the product operates commercially there.
      </Alert>

      <div className="legal-body mt-10 space-y-8">{children}</div>

      <div className="mt-14 border-t border-white/[0.06] pt-8">
        <p className="text-sm text-muted">
          Questions about this document?{" "}
          <Link href="/support" className="text-volt-300 underline underline-offset-2">
            Contact support
          </Link>
          .
        </p>
      </div>
    </div>
  );
}

export function LegalSection({
  n,
  title,
  children,
}: {
  n: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h2 className="text-xl font-bold tracking-tight text-white">
        <span className="tnum mr-2 text-volt-400/50">{n}</span>
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-white/70 text-pretty">
        {children}
      </div>
    </section>
  );
}

export function LegalList({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-volt-400/60" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
