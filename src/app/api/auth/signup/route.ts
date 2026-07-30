import type { NextRequest } from "next/server";
import { created, handler, limit, parseBody, clientIp } from "@/lib/api";
import { signUpSchema } from "@/lib/validation/schemas";
import { signUp } from "@/lib/auth/service";
import { setSessionCookie } from "@/lib/auth/session";

export const POST = handler(async (req: NextRequest) => {
  await limit(req, "signup", 5, 3600);
  const input = await parseBody(req, signUpSchema);

  const result = await signUp(input, {
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent"),
  });

  await setSessionCookie(result.token, result.expiresAt);
  return created({ userId: result.userId, redirect: "/app/link-games" });
});
