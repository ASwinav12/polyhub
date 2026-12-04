"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import type { ResourceKind } from "@/lib/constants";
import { friendlyError, publicFileUrl } from "@/lib/utils";

/** Records the download in the database, then saves the public file. */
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
  const { toast } = useToast();

  async function download() {
    if (busy) return;
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.rpc("record_download", { p_kind: kind, p_id: id });
    if (error) {
      toast({ title: "Download could not be recorded", description: friendlyError(error), variant: "error" });
      setBusy(false);
      return;
    }

    const url = publicFileUrl("materials", filePath);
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
      URL.revokeObjectURL(objectUrl);
    } catch {
      // Fall back to the browser's own viewer.
      window.open(url, "_blank", "noopener,noreferrer");
    }
    setBusy(false);
  }

  return (
    <Button onClick={() => void download()} disabled={busy} {...buttonProps}>
      {busy ? <Spinner /> : <Download className="h-4 w-4" />}
      {label}
    </Button>
  );
}
