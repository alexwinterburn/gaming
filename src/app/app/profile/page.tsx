import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getPolicy } from "@/lib/compliance/service";
import { formatDate } from "@/lib/utils";
import {
  Alert,
  Avatar,
  Badge,
  ButtonLink,
  Card,
  DetailRow,
  SectionHeading,
  StatusBadge,
} from "@/components/ui";
import { ProfileForm } from "@/components/app/profile-form";
import { ResponsiblePlayPanel } from "@/components/app/responsible-play";

export const metadata: Metadata = { title: "Profile" };
export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const sessionUser = await requireUser();

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: sessionUser.id },
    include: {
      profile: true,
      partner: true,
      consents: { orderBy: { createdAt: "desc" }, take: 6 },
      _count: { select: { entries: true, gameAccounts: true } },
    },
  });

  const [policy, games] = await Promise.all([
    getPolicy(user.countryCode, user.regionCode),
    prisma.game.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
  ]);

  const displayName = user.profile?.displayName ?? user.email.split("@")[0];

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      {/* ---------------------------------------------------------- Head */}
      <Card raised className="p-6">
        <div className="flex flex-wrap items-center gap-5">
          <Avatar name={displayName} src={user.profile?.avatarUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-white">{displayName}</h1>
            <p className="text-sm text-muted">{user.email}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <StatusBadge status={user.status} />
              <Badge tone="muted">
                {policy.countryCode}
                {user.regionCode ? `-${user.regionCode}` : ""}
              </Badge>
              {user.role !== "PLAYER" && <Badge tone="surge">{user.role}</Badge>}
              {user.kycStatus === "APPROVED" && <Badge tone="volt">ID verified</Badge>}
            </div>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-3 gap-3 border-t border-white/[0.06] pt-5">
          <MiniStat label="Games linked" value={String(user._count.gameAccounts)} />
          <MiniStat label="Challenges entered" value={String(user._count.entries)} />
          <MiniStat label="Member since" value={formatDate(user.createdAt)} />
        </div>
      </Card>

      {!user.emailVerifiedAt && (
        <Alert tone="prize" title="Confirm your email">
          Email confirmation is required before your first withdrawal. In this build, confirmation
          is triggered from the admin console rather than by a live mail provider.
        </Alert>
      )}

      {/* ------------------------------------------------------- Details */}
      <section>
        <SectionHeading title="Profile" className="mb-5" />
        <ProfileForm
          profile={{
            displayName,
            bio: user.profile?.bio ?? "",
            city: user.profile?.city ?? "",
            avatarUrl: user.profile?.avatarUrl ?? "",
            marketingOptIn: user.profile?.marketingOptIn ?? false,
            pushOptIn: user.profile?.pushOptIn ?? false,
            preferredGameId: user.profile?.preferredGameId ?? "",
          }}
          games={games.map((g) => ({ id: g.id, name: g.name }))}
        />
      </section>

      {/* --------------------------------------------- Responsible play */}
      <section>
        <SectionHeading
          title="Responsible play"
          description="Limits take effect immediately. Increases apply after a 24-hour cooling-off period."
          className="mb-5"
        />
        <ResponsiblePlayPanel
          limits={{
            depositLimitDaily: user.profile?.depositLimitDaily
              ? Number(user.profile.depositLimitDaily)
              : null,
            entryLimitDaily: user.profile?.entryLimitDaily
              ? Number(user.profile.entryLimitDaily)
              : null,
            sessionLimitMinutes: user.profile?.sessionLimitMinutes ?? null,
          }}
          selfExcludedUntil={user.selfExcludedUntil?.toISOString() ?? null}
        />
      </section>

      {/* -------------------------------------------------- Verification */}
      <section>
        <SectionHeading title="Identity verification" className="mb-5" />
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <StatusBadge status={user.kycStatus} />
              </div>
              <p className="mt-2 max-w-md text-sm text-muted text-pretty">
                {user.kycStatus === "APPROVED"
                  ? "Your identity is verified. No withdrawal thresholds apply to you."
                  : policy.kycRequiredForPlay
                    ? `${policy.countryCode} requires identity verification before paid entry.`
                    : `Required once your cumulative withdrawals reach ${Number(policy.kycThresholdCents) / 100} in ${policy.countryCode}.`}
              </p>
            </div>
            {user.kycStatus !== "APPROVED" && (
              <ButtonLink href="/support" variant="secondary" size="sm">
                Start verification
              </ButtonLink>
            )}
          </div>
          <p className="mt-4 rounded-lg bg-white/[0.03] p-3 text-xs text-muted text-pretty">
            Identity verification runs through a third-party provider. In this build it is a
            reviewable placeholder actioned from the admin console — no documents are collected or
            stored.
          </p>
        </Card>
      </section>

      {/* ------------------------------------------------------- Partner */}
      {user.partner && (
        <section>
          <SectionHeading title="Partner program" className="mb-5" />
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-bold text-white">@{user.partner.handle}</p>
                <p className="mt-1 text-sm text-muted">
                  Referral code{" "}
                  <span className="font-mono font-bold text-volt-300">
                    {user.partner.referralCode}
                  </span>
                </p>
              </div>
              <StatusBadge status={user.partner.status} />
            </div>
          </Card>
        </section>
      )}

      {/* ------------------------------------------------------ Consents */}
      <section>
        <SectionHeading
          title="Your consents"
          description="Every acceptance is recorded with its version and timestamp."
          className="mb-5"
        />
        <Card className="p-5">
          <div className="space-y-1">
            {user.consents.map((consent) => (
              <DetailRow key={consent.id} label={consent.kind.replace(/_/g, " ")}>
                <span className="text-muted">
                  v{consent.version} · {formatDate(consent.createdAt)}
                </span>
              </DetailRow>
            ))}
          </div>
          <div className="mt-4 flex gap-4 text-sm">
            <Link href="/legal/terms" className="text-volt-300 hover:underline">
              Terms
            </Link>
            <Link href="/legal/privacy" className="text-volt-300 hover:underline">
              Privacy
            </Link>
            <Link href="/legal/compliance" className="text-volt-300 hover:underline">
              Compliance
            </Link>
          </div>
        </Card>
      </section>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-2xs uppercase tracking-wider text-muted">{label}</p>
      <p className="tnum mt-1 text-sm font-bold text-white">{value}</p>
    </div>
  );
}
