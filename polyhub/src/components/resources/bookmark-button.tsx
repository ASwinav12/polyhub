"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Bookmark } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/database.types";
import { cn, friendlyError } from "@/lib/utils";

const COLUMN = {
  material: "material_id",
  paper: "paper_id",
  important_question: "important_question_id",
  video: "video_id",
} as const;

type BookmarkInsert = Database["public"]["Tables"]["bookmarks"]["Insert"];
type BookmarkColumn = keyof typeof COLUMN;

export function BookmarkButton({
  kind,
  id,
  initial = false,
  showLabel = false,
}: {
  kind: keyof typeof COLUMN;
  id: string;
  initial?: boolean;
  showLabel?: boolean;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [bookmarked, setBookmarked] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (busy) return;
    setBusy(true);
    const supabase = createClient();
    const column = COLUMN[kind as BookmarkColumn] ?? "material_id";
    if (bookmarked) {
      const { error } = await supabase.from("bookmarks").delete().eq("user_id", user.id).eq(column, id);
      if (error) toast({ title: "Could not remove bookmark", description: friendlyError(error), variant: "error" });
      else setBookmarked(false);
    } else {
      const row: BookmarkInsert = { user_id: user.id };
      row[column] = id;
      const { error } = await supabase.from("bookmarks").insert(row);
      if (error) toast({ title: "Could not save bookmark", description: friendlyError(error), variant: "error" });
      else {
        setBookmarked(true);
        toast({ title: "Saved", description: "Find it later in your dashboard.", variant: "success" });
      }
    }
    setBusy(false);
  }

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={bookmarked}
      aria-label={bookmarked ? "Remove bookmark" : "Bookmark"}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-sm transition-colors hover:bg-surface-2",
        bookmarked ? "text-brand" : "text-muted hover:text-ink",
      )}
    >
      <Bookmark className={cn("h-4 w-4", bookmarked && "fill-current")} />
      {showLabel && <span>{bookmarked ? "Saved" : "Save"}</span>}
    </button>
  );
}
