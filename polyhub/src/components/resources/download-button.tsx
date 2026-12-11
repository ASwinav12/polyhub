"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { createClient } from "@/lib/supabase/client";
import type { ResourceKind } from "@/lib/constants";
import { publicFileUrl } from "@/lib/utils";

/** Saves a public file while recording download analytics on a best-effort basis. */
export function DownloadButton({
  kind,
  id,
  filePath,
  fileName,
  label = "Download",
  ...buttonProps
}: {
  kind: ResourceKind;
  id: string;
  filePath: string;
  fileName: string;
  label?: string;
} & Omit<ButtonProps, "onClick" | "children">) {
  const [busy, setBusy] = useState(false);

  async function download() {
    if (busy) return;
    setBusy(true);

    const url = publicFileUrl("materials", filePath);

    // Counting is best-effort analytics. Never make a public file inaccessible
    // because an RPC, session, or network request failed.
    void (async () => {
      try {
        const { error } = await createClient().rpc("record_download", { p_kind: kind, p_id: id });
        if (error) console.warn("Download tracking failed; continuing with public file access.", error);
      } catch {
        // The file download below is independent of download-count tracking.
      }
    })();

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("fetch_failed");
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = fileName || "document.pdf";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // Let the browser begin the download before releasing its object URL.
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch {
      // Fall back to the browser's own viewer if cross-origin fetch is blocked.
      window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button onClick={() => void download()} disabled={busy} {...buttonProps}>
      {busy ? <Spinner /> : <Download className="h-4 w-4" />}
      {label}
    </Button>
  );
}
