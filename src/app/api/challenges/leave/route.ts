import type { NextRequest } from "next/server";
import { z } from "zod";
import { handler, noContent, parseBody } from "@/lib/api";
import { requireActiveUser } from "@/lib/auth/session";
import { leaveChallenge } from "@/lib/challenges/service";

const schema = z.object({ challengeId: z.string().cuid() });

export const POST = handler(async (req: NextRequest) => {
  const user = await requireActiveUser();
  const { challengeId } = await parseBody(req, schema);
  await leaveChallenge({ userId: user.id, challengeId });
  return noContent();
});
