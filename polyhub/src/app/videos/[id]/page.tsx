import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { BookmarkButton } from "@/components/resources/bookmark-button";
import { ReportButton } from "@/components/resources/report-dialog";
import { ShareButton } from "@/components/resources/share-button";
import { VideoCard } from "@/components/resources/video-card";
import { VideoPlayer } from "@/components/resources/video-player";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { buttonClasses } from "@/components/ui/button";
import { getBookmarkSets } from "@/lib/auth";
import { getVideo, listVideos } from "@/lib/queries";
import { formatDate, isUuid } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Not found" };
  const video = await getVideo(id);
  return video ? { title: video.title, description: video.description ?? "Video lesson" } : { title: "Not found" };
}

export default async function VideoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const video = await getVideo(id);
  if (!video || video.status !== "approved") notFound();

  const [bookmarks, related] = await Promise.all([
    getBookmarkSets(),
    listVideos({ subject: video.subject_id ?? undefined, pageSize: 3 }),
  ]);
  const more = related.items.filter((item) => item.id !== video.id).slice(0, 2);

  return (
    <div className="container-page py-8 sm:py-10">
      <nav className="mb-6 flex flex-wrap items-center gap-1.5 text-sm text-muted" aria-label="Breadcrumb">
        <Link href="/" className="hover:text-ink">Home</Link>
        <span>/</span>
        <Link href="/videos" className="hover:text-ink">Videos</Link>
        <span>/</span>
        <span className="truncate text-ink">{video.title}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
        <div>
          <VideoPlayer youtubeId={video.youtube_video_id} title={video.title} />
          <h1 className="mt-6 text-2xl font-bold tracking-tight text-ink sm:text-3xl">{video.title}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge variant="success">
              <ShieldCheck className="h-3 w-3" /> Approved
            </Badge>
            {video.subject && <Badge variant="mono">{video.subject.code} · {video.subject.name}</Badge>}
            {video.semester && <Badge variant="mono">SEM {video.semester.number}</Badge>}
            {video.branch && <Badge variant="mono">{video.branch.code}</Badge>}
          </div>
          <p className="mt-4 leading-relaxed text-muted">{video.description || "No description was provided."}</p>

          <div className="mt-6 flex flex-wrap items-center gap-1">
            <BookmarkButton kind="video" id={video.id} initial={bookmarks.video.has(video.id)} showLabel />
            <ShareButton title={video.title} showLabel />
            <a
              href={`https://www.youtube.com/watch?v=${video.youtube_video_id}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClasses({ variant: "ghost", size: "sm" })}
            >
              <ExternalLink className="h-4 w-4" />
              Open on YouTube
            </a>
            <ReportButton targetType="video" targetId={video.id} variant="ghost" label="Report" />
          </div>
        </div>

        <aside className="space-y-5">
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-ink">Details</h2>
            <dl className="mt-3 space-y-2.5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Shared by</dt>
                <dd className="truncate font-medium text-ink">{video.author?.display_name ?? "Anonymous"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Added</dt>
                <dd className="font-medium text-ink">{formatDate(video.created_at)}</dd>
              </div>
            </dl>
            <p className="mt-4 border-t border-line pt-4 text-xs leading-relaxed text-muted">
              This video is streamed from YouTube. PolyHub does not download, store or re-host any video content.
            </p>
          </Card>

          {more.length > 0 && (
            <div>
              <h2 className="mb-3 text-sm font-semibold text-ink">More in this subject</h2>
              <div className="space-y-4">
                {more.map((item) => (
                  <VideoCard key={item.id} video={item} />
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
