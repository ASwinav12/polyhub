"use client";

import { Share2 } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

export function ShareButton({ title, showLabel = false }: { title: string; showLabel?: boolean }) {
  const { toast } = useToast();

  async function share() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        // The user dismissed the share sheet; fall through to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Link copied", description: "Share it with your classmates.", variant: "success" });
    } catch {
      toast({ title: "Could not copy the link", description: "Copy the address from your browser instead.", variant: "error" });
    }
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      aria-label="Share"
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-ink",
      )}
    >
      <Share2 className="h-4 w-4" />
      {showLabel && <span>Share</span>}
    </button>
  );
}
