"use client";

import { useState } from "react";
import { Play } from "lucide-react";

/** Click-to-load YouTube embed (privacy-enhanced domain). No video is ever downloaded or re-hosted. */
export function VideoPlayer({ youtubeId, title }: { youtubeId: string; title: string }) {
  const [active, setActive] = useState(false);
  const thumbnail = `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;

  if (!active) {
    return (
      <button
        type="button"
        onClick={() => setActive(true)}
        className="group relative block aspect-video w-full overflow-hidden rounded-2xl border border-line bg-black"
        aria-label={`Play ${title} on YouTube`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={thumbnail} alt="" className="h-full w-full object-cover opacity-85 transition-opacity group-hover:opacity-100" />
        <span className="absolute inset-0 flex items-center justify-center bg-black/30">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand text-brand-ink shadow-xl transition-transform group-hover:scale-105">
            <Play className="h-7 w-7 fill-current" />
          </span>
        </span>
        <span className="absolute bottom-3 left-3 rounded-lg bg-black/70 px-2.5 py-1 text-xs text-white">
          Plays on YouTube · no download
        </span>
      </button>
    );
  }

  return (
    <div className="aspect-video w-full overflow-hidden rounded-2xl border border-line bg-black">
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&modestbranding=1`}
        title={title}
        className="h-full w-full"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
      />
    </div>
  );
}
