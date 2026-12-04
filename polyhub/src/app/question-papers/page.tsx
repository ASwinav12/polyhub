import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { FileQuestion, Upload } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ResourceFilters } from "@/components/resources/resource-filters";
import { LibraryShell, ResourceGrid } from "@/components/resources/resource-grid";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { getBookmarkSets } from "@/lib/auth";
import { PAGE_SIZE } from "@/lib/constants";
import { defaultCourseId, getCatalog, listPapers } from "@/lib/queries";
import { pageHref, parseResourceParams } from "@/lib/search-params";

export const metadata: Metadata = { title: "Previous Year Question Papers" };
export const dynamic = "force-dynamic";

export default async function QuestionPapersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params = parseResourceParams(sp);
  const catalog = await getCatalog();
  const courseId = params.course ?? defaultCourseId(catalog);
  const [{ items, total }, bookmarks] = await Promise.all([
    listPapers({ ...params, course: courseId }),
    getBookmarkSets(),
  ]);

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Library"
            title="Previous Year Question Papers"
            description="Regular and supplementary exam papers, with model papers where available. Sorted by year, then by subject."
            actions={
              <SessionLink href="/contribute" className={buttonClasses()}>
                <Upload className="h-4 w-4" />
                Submit a paper
              </SessionLink>
            }
          />
        </div>
      </div>

      <LibraryShell
        filters={<ResourceFilters kind="paper" catalog={catalog} params={params} courseId={courseId} />}
        total={total}
        footer={<Pagination page={params.page ?? 1} pageSize={PAGE_SIZE} total={total} buildHref={(p) => pageHref("/question-papers", params, p)} />}
      >
        {items.length === 0 ? (
          <EmptyState
            icon={<FileQuestion className="h-6 w-6" />}
            title="No question papers match these filters"
            description="Try another year or exam type, or upload a paper from your collection."
            action={
              <SessionLink href="/contribute" className={buttonClasses({ variant: "secondary" })}>
                Submit a paper
              </SessionLink>
            }
          />
        ) : (
          <ResourceGrid kind="paper" items={items} bookmarks={bookmarks.paper} />
        )}
      </LibraryShell>
    </>
  );
}
