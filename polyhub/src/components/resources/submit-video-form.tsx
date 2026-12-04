"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Video } from "lucide-react";
import { AcademicSelects, type AcademicValue } from "@/components/academic-selects";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth-provider";
import { createClient } from "@/lib/supabase/client";
import type { Catalog } from "@/lib/types";
import { friendlyError } from "@/lib/utils";
import { parseYouTubeId, videoSchema } from "@/lib/validations";

export function SubmitVideoForm({ catalog, defaultCourseId }: { catalog: Catalog; defaultCourseId: string }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const router = useRouter();
  const [academic, setAcademic] = useState<AcademicValue>({
    courseId: defaultCourseId,
    branchId: "",
    semesterId: "",
    subjectId: "",
  });
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = videoSchema.safeParse({
      url,
      title,
      description,
      courseId: academic.courseId,
      branchId: academic.branchId,
      semesterId: academic.semesterId,
      subjectId: academic.subjectId,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the form.");
      return;
    }
    const youtubeId = parseYouTubeId(parsed.data.url);
    if (!youtubeId) {
      setError("That does not look like a YouTube video link.");
      return;
    }
    if (!user) {
      setError("Please sign in to submit a video.");
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { error: insertError } = await supabase.from("educational_videos").insert({
      submitted_by: user.id,
      youtube_url: parsed.data.url,
      youtube_video_id: youtubeId,
      title: parsed.data.title,
      description: parsed.data.description || null,
      course_id: parsed.data.courseId,
      branch_id: parsed.data.branchId || null,
      semester_id: parsed.data.semesterId,
      subject_id: parsed.data.subjectId || null,
    });
    setBusy(false);
    if (insertError) {
      setError(friendlyError(insertError));
      return;
    }
    toast({
      title: "Video submitted",
      description: "A moderator will review it before it appears in the hub.",
      variant: "success",
    });
    router.push("/dashboard?tab=videos");
    router.refresh();
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-5">
      {error && <Alert variant="error">{error}</Alert>}

      <Field label="YouTube link" htmlFor="video-url" required hint="Only public or unlisted youtube.com / youtu.be links are accepted">
        <Input
          id="video-url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://www.youtube.com/watch?v=…"
          inputMode="url"
        />
      </Field>

      <Field label="Title" htmlFor="video-title" required>
        <Input id="video-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} placeholder="e.g. Binary trees explained" />
      </Field>

      <AcademicSelects catalog={catalog} value={academic} onChange={setAcademic} />

      <Field label="Description" htmlFor="video-description" hint="What does this lesson cover? Which topics does it help with?">
        <Textarea id="video-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} />
      </Field>

      <div className="flex items-center gap-3">
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? <Spinner /> : <Video className="h-4 w-4" />}
          Submit for review
        </Button>
        <p className="text-xs text-muted">Videos are embedded from YouTube. Nothing is downloaded or stored.</p>
      </div>
    </form>
  );
}
