import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { formatDate } from "@/lib/utils";
import { Badge, Card, EmptyState, SectionHeading } from "@/components/ui";
import { CmsEditor } from "@/components/admin/cms-editor";

export const metadata: Metadata = { title: "CMS" };
export const dynamic = "force-dynamic";

export default async function CmsPage() {
  await requirePermission("cms.manage");
  const blocks = await prisma.cmsBlock.findMany({ orderBy: { key: "asc" } });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <SectionHeading
        title="Content blocks"
        description="Editable copy surfaced across the marketing site and app. Every save increments the version so a rollback target always exists."
      />

      <CmsEditor
        blocks={blocks.map((b) => ({
          key: b.key,
          title: b.title,
          body: b.body,
          published: b.published,
          version: b.version,
        }))}
      />

      <section>
        <h2 className="mb-4 text-lg font-bold text-white">All blocks</h2>
        {blocks.length === 0 ? (
          <Card>
            <EmptyState title="No content blocks" description="Create one above." />
          </Card>
        ) : (
          <div className="space-y-3">
            {blocks.map((block) => (
              <Card key={block.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-muted">{block.key}</p>
                    <h3 className="mt-1 font-bold text-white">{block.title}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={block.published ? "volt" : "muted"}>
                      {block.published ? "Published" : "Draft"}
                    </Badge>
                    <Badge tone="muted">v{block.version}</Badge>
                  </div>
                </div>
                <p className="mt-3 line-clamp-3 text-sm text-muted text-pretty">{block.body}</p>
                <p className="mt-3 text-2xs text-muted-soft">
                  Updated {formatDate(block.updatedAt, true)} · {block.locale}
                </p>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
