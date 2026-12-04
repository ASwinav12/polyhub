"use client";

import { useState } from "react";
import { ExternalLink, Eye } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

/** Lazy PDF preview: the viewer is only mounted while the dialog is open. */
export function PdfPreview({ url, title, label = "Preview" }: { url: string; title: string; label?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Eye className="h-4 w-4" />
        {label}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        description="PDF preview"
        size="full"
        footer={
          <>
            <a href={url} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: "secondary" })}>
              <ExternalLink className="h-4 w-4" />
              Open in new tab
            </a>
            <Button onClick={() => setOpen(false)}>Close</Button>
          </>
        }
      >
        <div className="h-[68vh] w-full overflow-hidden rounded-xl border border-line bg-surface-2">
          <iframe src={`${url}#view=FitH`} title={title} className="h-full w-full" loading="lazy" />
        </div>
        <p className="mt-3 text-xs text-muted">
          If the preview does not load on your device, open the document in a new tab.
        </p>
      </Modal>
    </>
  );
}
