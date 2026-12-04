import Link from "next/link";
import { Play } from "lucide-react";
import { InteractiveCard } from "@/components/motion/docker-motion";
import { BookmarkButton } from "@/components/resources/bookmark-button";
import { ShareButton } from "@/components/resources/share-button";
import { Badge } from "@/components/ui/badge";
import type { Video } from "@/lib/types";
import { formatDate, youtubeThumbnail } from "@/lib/utils";

export function VideoCard({ video, bookmarked = false }: { video: Video; bookmarked?: boolean }) {
  return (
    <InteractiveCard className="group flex h-full flex-col overflow-hidden">
      <Link href={`/videos/${video.id}`} className="relative aspect-video overflow-hidden bg-surface-2" aria-label={video.title}>
        {video.youtube_video_id ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={youtubeThumbnail(video.youtube_video_id)}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted">
            <Play className="h-10 w-10" />
          </div>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand text-brand-ink shadow-lg">
            <Play className="h-5 w-5 fill-current" />
          </span>
        </span>
      </Link>

      <div className="flex flex-1 flex-col p-5">
        <Link href={`/videos/${video.id}`}>
          <h3 className="line-clamp-2 text-base font-semibold text-ink transition-colors group-hover:text-brand">
            {video.title}
          </h3>
        </Link>
        <p className="mt-1.5 line-clamp-2 text-sm text-muted">{video.description || "No description provided."}</p>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {video.subject && <Badge variant="mono">{video.subject.code}</Badge>}
          {video.semester && <Badge variant="mono">SEM {video.semester.number}</Badge>}
          {video.branch && <Badge variant="mono">{video.branch.code}</Badge>}
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 pt-4 text-xs text-muted">
          <span className="truncate">{video.author?.display_name ?? "Anonymous"}</span>
          <span className="shrink-0">{formatDate(video.created_at)}</span>
        </div>
      </div>

      <div className="flex items-center justify-end gap-0.5 border-t border-line px-3 py-2">
        <BookmarkButton kind="video" id={video.id} initial={bookmarked} />
        <ShareButton title={video.title} />
      </div>
    </InteractiveCard>
  );
}
