import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { BookOpen, Upload } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ResourceFilters } from "@/components/resources/resource-filters";
import { LibraryShell, ResourceGrid } from "@/components/resources/resource-grid";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { getBookmarkSets } from "@/lib/auth";
import { PAGE_SIZE } from "@/lib/constants";
import { defaultCourseId, getCatalog, listMaterials } from "@/lib/queries";
import { pageHref, parseResourceParams } from "@/lib/search-params";

export const metadata: Metadata = { title: "Study Materials" };
export const dynamic = "force-dynamic";

export default async function MaterialsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params = parseResourceParams(sp);
  const catalog = await getCatalog();
  const courseId = params.course ?? defaultCourseId(catalog);
  const [{ items, total }, bookmarks] = await Promise.all([
    listMaterials({ ...params, course: courseId }),
    getBookmarkSets(),
  ]);

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Library"
            title="Study Materials"
            description="Notes, textbooks, lab manuals, question banks and presentations. Only verified documents are listed."
            actions={
              <SessionLink href="/contribute" className={buttonClasses()}>
                <Upload className="h-4 w-4" />
                Contribute
              </SessionLink>
            }
          />
        </div>
      </div>

      <LibraryShell
        filters={<ResourceFilters kind="material" catalog={catalog} params={params} courseId={courseId} />}
        total={total}
        footer={<Pagination page={params.page ?? 1} pageSize={PAGE_SIZE} total={total} buildHref={(p) => pageHref("/materials", params, p)} />}
      >
        {items.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-6 w-6" />}
            title="No materials match these filters"
            description="Try a different semester or subject, or be the first to contribute."
            action={
              <SessionLink href="/contribute" className={buttonClasses({ variant: "secondary" })}>
                Contribute material
              </SessionLink>
            }
          />
        ) : (
          <ResourceGrid kind="material" items={items} bookmarks={bookmarks.material} />
        )}
      </LibraryShell>
    </>
  );
}
