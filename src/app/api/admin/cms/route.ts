import type { NextRequest } from "next/server";
import { handler, ok, parseBody } from "@/lib/api";
import { cmsBlockSchema } from "@/lib/validation/schemas";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { audit } from "@/lib/audit";

export const GET = handler(async () => {
  await requirePermission("cms.manage");
  const items = await prisma.cmsBlock.findMany({ orderBy: { key: "asc" } });
  return ok({ items });
});

export const PUT = handler(async (req: NextRequest) => {
  const actor = await requirePermission("cms.manage");
  const input = await parseBody(req, cmsBlockSchema);

  const existing = await prisma.cmsBlock.findUnique({ where: { key: input.key } });

  const block = await prisma.cmsBlock.upsert({
    where: { key: input.key },
    create: {
      key: input.key,
      locale: input.locale ?? "en",
      title: input.title,
      body: input.body,
      published: input.published ?? true,
      data: (input.data ?? {}) as Prisma.InputJsonValue,
    },
    update: {
      title: input.title,
      body: input.body,
      published: input.published ?? true,
      data: (input.data ?? {}) as Prisma.InputJsonValue,
      // Version increments on every publish so a rollback target always exists.
      version: { increment: 1 },
    },
  });

  await audit({
    actorId: actor.id,
    actorRole: actor.role,
    action: "cms.update",
    entityType: "CmsBlock",
    entityId: block.id,
    summary: `CMS block "${input.key}" saved (v${block.version})`,
    before: existing ? { title: existing.title, published: existing.published } : undefined,
    after: { title: block.title, published: block.published },
  });

  return ok({ block });
});
