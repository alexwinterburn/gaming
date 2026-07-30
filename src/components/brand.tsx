import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Wordmark. The mark is three ascending bars — a podium — which doubles as the
 * "rising rating" motif used across the product.
 */
export function Logo({
  className,
  href = "/",
  compact,
}: {
  className?: string;
  href?: string | null;
  compact?: boolean;
}) {
  const inner = (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span className="relative flex h-8 w-8 items-end justify-center gap-[3px] rounded-lg bg-volt-400 px-1.5 pb-1.5">
        <span className="h-2.5 w-1 rounded-[1px] bg-ink-950/85" />
        <span className="h-4 w-1 rounded-[1px] bg-ink-950" />
        <span className="h-1.5 w-1 rounded-[1px] bg-ink-950/60" />
      </span>
      {!compact && (
        <span className="text-lg font-extrabold tracking-tight text-white">
          Podium
        </span>
      )}
    </span>
  );

  if (!href) return inner;
  return (
    <Link href={href} aria-label="Podium home" className="shrink-0">
      {inner}
    </Link>
  );
}

/** Small trust strip used under CTAs across marketing. */
export function TrustLine({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted", className)}>
      18+ (or 19/21 where required) · Skill-based · Play responsibly
    </p>
  );
}
