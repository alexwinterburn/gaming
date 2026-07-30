import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { profileUpdateSchema } from "@/lib/validation/schemas";
import { requireActiveUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { conflict } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { getSkillSummaries } from "@/lib/skill/service";
import { getWallet } from "@/lib/wallet/service";

export const GET = handler(async () => {
  const user = await requireActiveUser();
  const [profile, wallet, skills] = await Promise.all([
    prisma.userProfile.findUnique({ where: { userId: user.id } }),
    getWallet(user.id),
    getSkillSummaries(user.id),
  ]);

  return ok({
    id: user.id,
    email: user.email,
    role: user.role,
    status: user.status,
    kycStatus: user.kycStatus,
    countryCode: user.countryCode,
    onboardingStep: user.onboardingStep,
    profile,
    wallet,
    skills,
  });
});

export const PATCH = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  const input = await parseBody(req, profileUpdateSchema);

  if (input.displayName) {
    const taken = await prisma.userProfile.findFirst({
      where: { displayName: input.displayName, userId: { not: user.id } },
      select: { id: true },
    });
    if (taken) throw conflict("That display name is taken.");
  }

  const before = await prisma.userProfile.findUnique({ where: { userId: user.id } });

  const profile = await prisma.userProfile.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      displayName: input.displayName ?? user.email.split("@")[0],
      bio: input.bio ?? null,
      city: input.city ?? null,
      timezone: input.timezone ?? "UTC",
      avatarUrl: input.avatarUrl || null,
      marketingOptIn: input.marketingOptIn ?? false,
      pushOptIn: input.pushOptIn ?? false,
      preferredGameId: input.preferredGameId || null,
    },
    update: {
      ...(input.displayName ? { displayName: input.displayName } : {}),
      ...(input.bio !== undefined ? { bio: input.bio || null } : {}),
      ...(input.city !== undefined ? { city: input.city || null } : {}),
      ...(input.timezone ? { timezone: input.timezone } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl || null } : {}),
      ...(input.marketingOptIn !== undefined ? { marketingOptIn: input.marketingOptIn } : {}),
      ...(input.pushOptIn !== undefined ? { pushOptIn: input.pushOptIn } : {}),
      ...(input.preferredGameId !== undefined
        ? { preferredGameId: input.preferredGameId || null }
        : {}),
      // A zero limit means "no limit"; anything else is stored as cents.
      ...(input.depositLimitDaily !== undefined
        ? { depositLimitDaily: input.depositLimitDaily > 0 ? BigInt(input.depositLimitDaily) : null }
        : {}),
      ...(input.entryLimitDaily !== undefined
        ? { entryLimitDaily: input.entryLimitDaily > 0 ? BigInt(input.entryLimitDaily) : null }
        : {}),
      ...(input.sessionLimitMinutes !== undefined
        ? { sessionLimitMinutes: input.sessionLimitMinutes }
        : {}),
    },
  });

  const limitsChanged =
    input.depositLimitDaily !== undefined ||
    input.entryLimitDaily !== undefined ||
    input.sessionLimitMinutes !== undefined;

  if (limitsChanged) {
    // Limit changes are a responsible-play control, so they are audited even
    // though the player made them themselves.
    await audit({
      actorId: user.id,
      action: "profile.limits_update",
      entityType: "UserProfile",
      entityId: profile.id,
      summary: "Play limits updated",
      before: {
        depositLimitDaily: before?.depositLimitDaily ? Number(before.depositLimitDaily) : null,
        entryLimitDaily: before?.entryLimitDaily ? Number(before.entryLimitDaily) : null,
        sessionLimitMinutes: before?.sessionLimitMinutes ?? null,
      },
      after: {
        depositLimitDaily: profile.depositLimitDaily ? Number(profile.depositLimitDaily) : null,
        entryLimitDaily: profile.entryLimitDaily ? Number(profile.entryLimitDaily) : null,
        sessionLimitMinutes: profile.sessionLimitMinutes,
      },
    });
  }

  return ok({ profile });
});
