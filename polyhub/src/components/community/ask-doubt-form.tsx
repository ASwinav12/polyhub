"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { HelpCircle } from "lucide-react";
import { AcademicSelects, type AcademicValue } from "@/components/academic-selects";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import type { Catalog } from "@/lib/types";
import { friendlyError } from "@/lib/utils";
import { doubtSchema } from "@/lib/validations";

export function AskDoubtForm({
  catalog,
  defaultCourseId,
  onDone,
}: {
  catalog: Catalog;
  defaultCourseId: string;
  onDone?: () => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [academic, setAcademic] = useState<AcademicValue>({
    courseId: defaultCourseId,
    branchId: "",
    semesterId: "",
    subjectId: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = doubtSchema.safeParse({
      title,
      body,
      courseId: academic.courseId,
      branchId: academic.branchId,
      semesterId: academic.semesterId,
      subjectId: academic.subjectId,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the form.");
      return;
    }
    if (!user) {
      setError("Please sign in to ask a doubt.");
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { data, error: insertError } = await supabase
      .from("doubt_questions")
      .insert({
        user_id: user.id,
        title: parsed.data.title,
        body: parsed.data.body,
        course_id: parsed.data.courseId || null,
        branch_id: parsed.data.branchId || null,
        semester_id: parsed.data.semesterId || null,
        subject_id: parsed.data.subjectId || null,
      })
      .select("id")
      .single();
    setBusy(false);
    if (insertError || !data) {
      setError(friendlyError(insertError));
      return;
    }
    toast({ title: "Doubt posted", description: "You will be notified when someone answers.", variant: "success" });
    onDone?.();
    router.push(`/doubts/${data.id}`);
    router.refresh();
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
      {error && <Alert variant="error">{error}</Alert>}
      <Field label="Question" htmlFor="doubt-title" required hint="Be specific. Include the subject and the topic.">
        <Input
          id="doubt-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={200}
          placeholder="e.g. Why does a stack overflow in recursion?"
        />
      </Field>
      <Field label="Details" htmlFor="doubt-body" required hint="What have you tried? Where are you stuck?">
        <Textarea
          id="doubt-body"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={8000}
          className="min-h-[160px]"
        />
      </Field>
      <AcademicSelects catalog={catalog} value={academic} onChange={setAcademic} />
      <div className="flex items-center gap-3">
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? <Spinner /> : <HelpCircle className="h-4 w-4" />}
          Post doubt
        </Button>
        <p className="text-xs text-muted">Up to 6 doubts per hour.</p>
      </div>
    </form>
  );
}

export function AskDoubtButton({ catalog, defaultCourseId }: { catalog: Catalog; defaultCourseId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <HelpCircle className="h-4 w-4" />
        Ask a doubt
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Ask a doubt" description="Your question is public to signed-in students." size="lg">
        <AskDoubtForm catalog={catalog} defaultCourseId={defaultCourseId} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}
