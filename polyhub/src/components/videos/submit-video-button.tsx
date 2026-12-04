"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { SubmitVideoForm } from "@/components/resources/submit-video-form";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { Catalog } from "@/lib/types";

export function SubmitVideoButton({ catalog, defaultCourseId }: { catalog: Catalog; defaultCourseId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        Submit a video
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Submit a YouTube lesson" description="Reviewed by a moderator before it is listed" size="lg">
        <SubmitVideoForm catalog={catalog} defaultCourseId={defaultCourseId} />
      </Modal>
    </>
  );
}
