import type { NextRequest } from "next/server";
import { handler, limit, ok, parseBody, clientIp } from "@/lib/api";
import { signInSchema } from "@/lib/validation/schemas";
import { signIn } from "@/lib/auth/service";
import { setSessionCookie } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { isStaff } from "@/lib/auth/rbac";

export const POST = handler(async (req: NextRequest) => {
  // Rate limited per IP *and* per email so neither a single host nor a
  // distributed attempt against one account gets unlimited guesses.
  await limit(req, "login-ip", 20, 900);
  const input = await parseBody(req, signInSchema);
  await limit(req, "login-email", 10, 900, input.email);

  const result = await signIn(input, {
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  await setSessionCookie(result.token, result.expiresAt);

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: result.userId },
    select: { role: true, onboardingStep: true },
  });

  const redirect = isStaff(user.role)
    ? "/admin"
    : user.onboardingStep === "PROFILE_COMPLETED"
      ? "/app/link-games"
      : "/app/dashboard";

  return ok({ userId: result.userId, redirect });
});
