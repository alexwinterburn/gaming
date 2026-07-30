import Link from "next/link";
import { Logo } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-30" aria-hidden />
      <div
        className="pointer-events-none absolute left-1/2 top-0 h-[380px] w-[720px] -translate-x-1/2 rounded-full bg-volt-400/[0.08] blur-[120px]"
        aria-hidden
      />

      <header className="relative border-b border-white/[0.06]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo />
          <Link href="/" className="text-sm text-muted transition-colors hover:text-white">
            Back to site
          </Link>
        </div>
      </header>

      <main id="main" className="relative flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-md">{children}</div>
      </main>

      <footer className="relative border-t border-white/[0.06] py-5">
        <p className="text-center text-xs text-muted-soft">
          18+ (19/21 where required) · Skill-based competitions ·{" "}
          <Link href="/legal/responsible-play" className="hover:text-white">
            Play responsibly
          </Link>
        </p>
      </footer>
    </div>
  );
}
