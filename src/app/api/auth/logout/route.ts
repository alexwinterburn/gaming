import { handler, noContent } from "@/lib/api";
import { clearSessionCookie, getCurrentUser, revokeSession } from "@/lib/auth/session";

export const POST = handler(async () => {
  const user = await getCurrentUser();
  if (user) await revokeSession(user.sessionId);
  await clearSessionCookie();
  return noContent();
});
