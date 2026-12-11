import type { Metadata } from "next";
import Link from "next/link";
import { Video } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { VideoCard } from "@/components/resources/video-card";
import { VideoFilters } from "@/components/resources/video-filters";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { getBookmarkSets } from "@/lib/auth";
import { PAGE_SIZE } from "@/lib/constants";
import { defaultCourseId, getCatalog, listVideos } from "@/lib/queries";
import { buildQuery, parseResourceParams } from "@/lib/search-params";
import { SubmitVideoButton } from "@/components/videos/submit-video-button";

export const metadata: Metadata = { title: "Video Learning Hub" };
export const dynamic = "force-dynamic";

export default async function VideosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params = parseResourceParams(sp);
  const catalog = await getCatalog();
  const courseId = params.course ?? defaultCourseId(catalog);
  const hasFilters = Boolean(params.q || params.course || params.branch || params.semester || params.subject);
  const [{ items, total }, bookmarks] = await Promise.all([
    listVideos({ ...params, course: courseId }),
    getBookmarkSets(),
  ]);

  const buildPageHref = (page: number) =>
    buildQuery("/videos", {
      q: params.q,
      course: params.course,
      branch: params.branch,
      semester: params.semester,
      subject: params.subject,
      page: page > 1 ? page : undefined,
    });

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Watch"
            title="Video Learning Hub"
            description="Student-recommended YouTube lessons, organised by subject and semester. Videos are embedded from YouTube and never downloaded or re-hosted."
            actions={<SubmitVideoButton catalog={catalog} defaultCourseId={courseId} />}
          />
        </div>
      </div>

      <div className="container-page grid gap-8 py-8 lg:grid-cols-[290px_1fr] lg:py-10">
        <aside aria-label="Filters">
          <VideoFilters catalog={catalog} params={params} courseId={courseId} />
        </aside>
        <section>
          <p className="mb-4 text-sm text-muted">{total === 1 ? "1 video" : `${total.toLocaleString()} videos`}</p>
          {items.length === 0 ? (
            <EmptyState
              icon={<Video className="h-6 w-6" />}
              title={hasFilters ? "No videos match these filters" : "No videos have been published yet"}
              description={
                hasFilters
                  ? "Try another semester or subject, or clear some filters."
                  : "Browse the verified question papers while videos are added, or submit a YouTube lesson for review."
              }
              action={
                <div className="flex flex-wrap justify-center gap-3">
                  <Link href="/question-papers" className={buttonClasses({ variant: "secondary" })}>
                    Browse question papers
                  </Link>
                  <SubmitVideoButton catalog={catalog} defaultCourseId={courseId} />
                </div>
              }
            />
          ) : (
            <StaggerGroup className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((video) => (
                <StaggerItem key={video.id} className="h-full">
                  <VideoCard video={video} bookmarked={bookmarks.video.has(video.id)} />
                </StaggerItem>
              ))}
            </StaggerGroup>
          )}
          <Pagination page={params.page ?? 1} pageSize={PAGE_SIZE} total={total} buildHref={buildPageHref} />
        </section>
      </div>
    </>
  );
}
