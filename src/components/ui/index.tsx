import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * UI primitives.
 *
 * Small, unopinionated, and composed everywhere else. Variants are closed sets
 * rather than free-form class props so the surface stays consistent as the app
 * grows — a "danger button" looks the same in the wallet and in admin.
 */

/* ------------------------------------------------------------------ Button */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "outline";
type ButtonSize = "sm" | "md" | "lg";

const BUTTON_BASE =
  "relative inline-flex select-none items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-150 disabled:pointer-events-none disabled:opacity-40 active:scale-[0.98]";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-volt-400 text-ink-950 hover:bg-volt-300 shadow-[0_8px_24px_-10px_rgba(138,255,60,0.7)]",
  secondary: "bg-white/[0.07] text-white hover:bg-white/[0.12] border border-white/10",
  ghost: "text-white/70 hover:text-white hover:bg-white/[0.06]",
  danger: "bg-danger-500 text-white hover:bg-danger-400",
  outline: "border border-volt-400/40 text-volt-300 hover:bg-volt-400/10",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-sm",
  md: "h-11 px-5 text-sm",
  lg: "h-13 px-7 text-base",
};

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "primary", size = "md", loading, fullWidth, children, disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        BUTTON_BASE,
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        fullWidth && "w-full",
        className,
      )}
      {...props}
    >
      {loading && <Spinner className="h-4 w-4" />}
      <span className={cn(loading && "opacity-70")}>{children}</span>
    </button>
  );
});

export function ButtonLink({
  href,
  className,
  variant = "primary",
  size = "md",
  fullWidth,
  children,
  ...props
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ComponentProps<typeof Link>, "href" | "className">) {
  return (
    <Link
      href={href}
      className={cn(
        BUTTON_BASE,
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        fullWidth && "w-full",
        className,
      )}
      {...props}
    >
      {children}
    </Link>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn("animate-spin", className)} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* -------------------------------------------------------------------- Card */

export function Card({
  className,
  raised,
  interactive,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { raised?: boolean; interactive?: boolean }) {
  return (
    <div
      className={cn(
        raised ? "surface-raised" : "surface",
        interactive &&
          "transition-all duration-200 hover:border-white/15 hover:shadow-lift hover:-translate-y-0.5",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("flex items-start justify-between gap-4 p-5 pb-0", className)} {...props}>
      {children}
    </div>
  );
}

export function CardTitle({ className, children, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3 className={cn("text-base font-semibold tracking-tight text-white", className)} {...props}>
      {children}
    </h3>
  );
}

export function CardBody({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("p-5", className)} {...props}>
      {children}
    </div>
  );
}

export function CardFooter({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("flex items-center gap-3 border-t border-white/[0.06] p-4", className)} {...props}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------- Badge */

type BadgeTone =
  | "neutral"
  | "volt"
  | "surge"
  | "prize"
  | "danger"
  | "muted";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-white/[0.07] text-white/80 border-white/10",
  volt: "bg-volt-400/12 text-volt-300 border-volt-400/25",
  surge: "bg-surge-500/12 text-surge-400 border-surge-500/25",
  prize: "bg-prize-500/12 text-prize-400 border-prize-500/25",
  danger: "bg-danger-500/12 text-danger-400 border-danger-500/25",
  muted: "bg-white/[0.04] text-muted border-white/[0.06]",
};

export function Badge({
  tone = "neutral",
  className,
  children,
  dot,
}: {
  tone?: BadgeTone;
  className?: string;
  children: React.ReactNode;
  dot?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-2xs font-semibold uppercase tracking-wider",
        BADGE_TONES[tone],
        className,
      )}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** Maps domain statuses to a consistent tone so colour means the same thing everywhere. */
const STATUS_TONES: Record<string, BadgeTone> = {
  OPEN: "volt", ACTIVE: "volt", LINKED: "volt", APPROVED: "volt", PAID: "volt",
  WON: "volt", AUTO_PASSED: "volt", SETTLED: "surge", COMPLETE: "volt",
  LOCKED: "surge", PROCESSING: "surge", SUBMITTED: "surge", IN_REVIEW: "surge",
  MANUAL_REVIEW: "prize", AWAITING_VERIFICATION: "prize", PENDING: "prize",
  COMPLIANCE_HOLD: "prize", REQUESTED: "prize", RESERVED: "prize", INVESTIGATING: "prize",
  OPEN_FLAG: "prize", ESCALATED: "prize", STALE: "prize", AUTO_PENDING: "prize",
  RESTRICTED: "danger", SUSPENDED: "danger", REJECTED: "danger", FAILED: "danger",
  DISQUALIFIED: "danger", CONFIRMED: "danger", AUTO_FAILED: "danger", CRITICAL: "danger",
  HIGH: "danger", LOST: "muted", VOID: "muted", CANCELLED: "muted", EXPIRED: "muted",
  CLOSED: "muted", DISMISSED: "muted", NOT_STARTED: "muted", DRAFT: "muted",
  MEDIUM: "prize", LOW: "volt",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const tone = STATUS_TONES[status] ?? "neutral";
  return (
    <Badge tone={tone} className={className} dot>
      {status.replace(/_/g, " ")}
    </Badge>
  );
}

/* ------------------------------------------------------------------- Input */

export type InputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  hint?: string;
  error?: string;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
};

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, label, hint, error, prefix, suffix, id, ...props },
  ref,
) {
  // useId must run unconditionally — putting it behind `??` changes hook order
  // between renders whenever the `id` or `name` prop appears or disappears.
  const generatedId = React.useId();
  const inputId = id ?? props.name ?? generatedId;
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-white/80">
          {label}
        </label>
      )}
      <div
        className={cn(
          "flex items-center gap-2 rounded-xl border bg-ink-850 px-3.5 transition-colors",
          error ? "border-danger-500/60" : "border-white/10 focus-within:border-volt-400/60",
        )}
      >
        {prefix && <span className="shrink-0 text-muted">{prefix}</span>}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined}
          className={cn(
            "h-11 w-full bg-transparent text-sm text-white placeholder:text-muted-soft focus:outline-none",
            className,
          )}
          {...props}
        />
        {suffix && <span className="shrink-0 text-muted">{suffix}</span>}
      </div>
      {error ? (
        <p id={`${inputId}-error`} className="mt-1.5 text-xs text-danger-400">
          {error}
        </p>
      ) : hint ? (
        <p id={`${inputId}-hint`} className="mt-1.5 text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string; hint?: string; error?: string }
>(function Select({ className, label, hint, error, id, children, ...props }, ref) {
  const generatedId = React.useId();
  const selectId = id ?? props.name ?? generatedId;
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={selectId} className="mb-1.5 block text-sm font-medium text-white/80">
          {label}
        </label>
      )}
      <select
        ref={ref}
        id={selectId}
        className={cn(
          "h-11 w-full appearance-none rounded-xl border bg-ink-850 bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%238B95A8%22 stroke-width=%222%22><path d=%22M6 9l6 6 6-6%22/></svg>')] bg-[length:18px] bg-[right_0.9rem_center] bg-no-repeat px-3.5 pr-10 text-sm text-white transition-colors focus:outline-none",
          error ? "border-danger-500/60" : "border-white/10 focus:border-volt-400/60",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      {error ? (
        <p className="mt-1.5 text-xs text-danger-400">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
});

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string; error?: string }
>(function Textarea({ className, label, hint, error, id, ...props }, ref) {
  const generatedId = React.useId();
  const areaId = id ?? props.name ?? generatedId;
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={areaId} className="mb-1.5 block text-sm font-medium text-white/80">
          {label}
        </label>
      )}
      <textarea
        ref={ref}
        id={areaId}
        className={cn(
          "w-full rounded-xl border bg-ink-850 px-3.5 py-3 text-sm text-white placeholder:text-muted-soft transition-colors focus:outline-none",
          error ? "border-danger-500/60" : "border-white/10 focus:border-volt-400/60",
          className,
        )}
        {...props}
      />
      {error ? (
        <p className="mt-1.5 text-xs text-danger-400">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
});

export function Checkbox({
  label,
  description,
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode; description?: string }) {
  const generatedId = React.useId();
  const id = props.id ?? props.name ?? generatedId;
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5 transition-colors hover:border-white/15",
        className,
      )}
    >
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-ink-800 text-volt-400 accent-volt-400"
        {...props}
      />
      <span className="min-w-0">
        <span className="block text-sm text-white/90">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
      </span>
    </label>
  );
}

/* -------------------------------------------------------------------- Stat */

export function Stat({
  label,
  value,
  sub,
  trend,
  tone = "default",
  className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  trend?: number;
  tone?: "default" | "volt" | "prize" | "danger";
  className?: string;
}) {
  const toneClass = {
    default: "text-white",
    volt: "text-volt-300",
    prize: "text-prize-400",
    danger: "text-danger-400",
  }[tone];

  return (
    <div className={cn("surface p-4", className)}>
      <p className="label">{label}</p>
      <p className={cn("tnum mt-2 text-2xl font-bold tracking-tight", toneClass)}>{value}</p>
      {(sub || trend !== undefined) && (
        <div className="mt-1 flex items-center gap-2 text-xs text-muted">
          {trend !== undefined && (
            <span
              className={cn(
                "tnum font-semibold",
                trend > 0 ? "text-volt-300" : trend < 0 ? "text-danger-400" : "text-muted",
              )}
            >
              {trend > 0 ? "▲" : trend < 0 ? "▼" : "—"} {Math.abs(Math.round(trend * 100))}%
            </span>
          )}
          {sub && <span className="truncate">{sub}</span>}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Progress */

export function Progress({
  value,
  className,
  tone = "volt",
  showLabel,
}: {
  value: number;
  className?: string;
  tone?: "volt" | "surge" | "prize" | "danger";
  showLabel?: boolean;
}) {
  const pct = Math.max(0, Math.min(100, value * 100));
  const bar = {
    volt: "bg-volt-400",
    surge: "bg-surge-500",
    prize: "bg-prize-500",
    danger: "bg-danger-500",
  }[tone];

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={cn("h-full rounded-full transition-all duration-500", bar)}
          style={{ width: `${pct}%` }}
        />
      </div>
      {showLabel && <span className="tnum shrink-0 text-xs text-muted">{Math.round(pct)}%</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ States */

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.05] text-muted">
          {icon}
        </div>
      )}
      <p className="text-base font-semibold text-white">{title}</p>
      {description && <p className="mt-1.5 max-w-sm text-sm text-muted text-pretty">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("relative overflow-hidden rounded-lg bg-white/[0.05]", className)}
      aria-hidden
    >
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/[0.06] to-transparent" />
    </div>
  );
}

export function Alert({
  tone = "neutral",
  title,
  children,
  className,
  action,
}: {
  tone?: "neutral" | "volt" | "prize" | "danger" | "surge";
  title?: string;
  children?: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  const tones = {
    neutral: "border-white/10 bg-white/[0.03]",
    volt: "border-volt-400/25 bg-volt-400/[0.07]",
    prize: "border-prize-500/25 bg-prize-500/[0.07]",
    danger: "border-danger-500/30 bg-danger-500/[0.08]",
    surge: "border-surge-500/25 bg-surge-500/[0.07]",
  }[tone];

  return (
    <div className={cn("rounded-xl border p-4", tones, className)} role={tone === "danger" ? "alert" : undefined}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {title && <p className="text-sm font-semibold text-white">{title}</p>}
          {children && <div className={cn("text-sm text-white/70", title && "mt-1")}>{children}</div>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Avatar */

export function Avatar({
  name,
  src,
  size = "md",
  className,
}: {
  name: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const sizes = {
    xs: "h-6 w-6 text-[10px]",
    sm: "h-8 w-8 text-xs",
    md: "h-10 w-10 text-sm",
    lg: "h-14 w-14 text-lg",
  }[size];

  const letters = name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={name} className={cn("rounded-full object-cover", sizes, className)} />;
  }

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-white/[0.14] to-white/[0.04] font-bold text-white/80",
        sizes,
        className,
      )}
      aria-hidden
    >
      {letters}
    </div>
  );
}

/* ------------------------------------------------------------------- Table */

export function Table({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("w-full overflow-x-auto scrollbar-thin", className)}>
      <table className="w-full min-w-[640px] border-collapse text-sm">{children}</table>
    </div>
  );
}

export function Th({ className, children, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        "border-b border-white/[0.06] px-4 py-3 text-left text-2xs font-semibold uppercase tracking-wider text-muted",
        className,
      )}
      {...props}
    >
      {children}
    </th>
  );
}

export function Td({ className, children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={cn("border-b border-white/[0.04] px-4 py-3 text-white/80", className)} {...props}>
      {children}
    </td>
  );
}

/* ------------------------------------------------------------------ Layout */

export function SectionHeading({
  eyebrow,
  title,
  description,
  action,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="label mb-2 text-volt-300">{eyebrow}</p>}
        <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl text-balance">{title}</h2>
        {description && <p className="mt-2 max-w-2xl text-sm text-muted text-pretty">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn("h-px w-full bg-white/[0.06]", className)} />;
}

/** Key/value row used throughout detail panels. */
export function DetailRow({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-2", className)}>
      <span className="shrink-0 text-sm text-muted">{label}</span>
      <span className="min-w-0 text-right text-sm font-medium text-white/90">{children}</span>
    </div>
  );
}
