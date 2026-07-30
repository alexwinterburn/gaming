import type { NextRequest } from "next/server";
import { created, handler, limit, ok, parseBody } from "@/lib/api";
import { supportTicketSchema } from "@/lib/validation/schemas";
import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";

/** Payment and verification issues jump the queue automatically. */
const PRIORITY: Record<string, "LOW" | "NORMAL" | "HIGH"> = {
  payments: "HIGH",
  verification: "HIGH",
  account: "NORMAL",
  technical: "NORMAL",
  partner: "LOW",
  general: "LOW",
};

export const GET = handler(async () => {
  const user = await requireUser();
  const tickets = await prisma.supportTicket.findMany({
    where: { userId: user.id },
    include: {
      messages: { where: { internal: false }, orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
    take: 25,
  });
  return ok({ items: tickets });
});

export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser();
  await limit(req, "ticket-create", 6, 3600, user.id);

  const input = await parseBody(req, supportTicketSchema);

  const ticket = await prisma.supportTicket.create({
    data: {
      userId: user.id,
      subject: input.subject,
      category: input.category,
      priority: PRIORITY[input.category] ?? "NORMAL",
      messages: { create: { authorId: user.id, body: input.body } },
    },
  });

  return created({ id: ticket.id, number: ticket.number, status: ticket.status });
});
