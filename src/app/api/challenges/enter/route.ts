import type { NextRequest } from "next/server";
import { clientIp, created, handler, limit, parseBody } from "@/lib/api";
import { enterChallengeSchema } from "@/lib/validation/schemas";
import { requireActiveUser } from "@/lib/auth/session";
import { enterChallenge } from "@/lib/challenges/service";
import { registerDevice } from "@/lib/auth/service";

export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  await limit(req, "challenge-enter", 30, 600, user.id);

  const input = await parseBody(req, enterChallengeSchema);
  const ip = clientIp(req);

  if (input.deviceFingerprint) {
    await registerDevice({
      userId: user.id,
      fingerprint: input.deviceFingerprint,
      userAgent: req.headers.get("user-agent"),
      ip,
    });
  }

  const result = await enterChallenge({
    userId: user.id,
    challengeId: input.challengeId,
    ip,
    deviceFingerprint: input.deviceFingerprint,
  });

  return created({
    entryId: result.entry.id,
    status: result.entry.status,
    targets: result.targets,
  });
});
