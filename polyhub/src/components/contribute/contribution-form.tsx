"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FileUp,
  Lock,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { AcademicSelects, type AcademicValue } from "@/components/academic-selects";
import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import { randomId } from "@/lib/random-id";
import type { Database } from "@/lib/database.types";
import { EXAM_SESSIONS, MATERIAL_TYPES, MATERIAL_TYPE_LABELS, MAX_FILE_SIZE_BYTES, academicYearOptions } from "@/lib/constants";
import { DEFAULT_REVISION, parseRevisionScheme, type RevisionScheme } from "@/lib/revisions";
import type { Catalog, Submission } from "@/lib/types";
import { cn, formatBytes, friendlyError } from "@/lib/utils";
import { submissionSchema } from "@/lib/validations";

type Suggestion = {
  courseId: string | null;
  branchId: string | null;
  semesterId: string | null;
  subjectId: string | null;
  subjectCode: string | null;
  materialType: string | null;
  academicYear: string | null;
  examSession: string | null;
  examYear: number | null;
  title: string | null;
  confidence: number;
  uncertain: boolean;
  reasons: string[];
};

type Analysis = {
  file: { name: string; size: number; hash: string; pageCount: number; textTruncated: boolean };
  textPreview: string;
  suggestion: Suggestion;
  duplicate: { own: number; others: number; published: number; isDuplicate: boolean; warning: string | null };
  ai: { used: boolean; note: string };
};

export function ContributionForm({
  catalog,
  defaultCourseId,
  existing,
}: {
  catalog: Catalog;
  defaultCourseId: string;
  existing?: Submission | null;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [title, setTitle] = useState(existing?.title ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [materialType, setMaterialType] = useState<string>(existing?.material_type ?? "study_notes");
  const [academic, setAcademic] = useState<AcademicValue>({
    courseId: existing?.course_id ?? defaultCourseId,
    branchId: existing?.branch_id ?? "",
    semesterId: existing?.semester_id ?? "",
    subjectId: existing?.subject_id ?? "",
  });
  const [revision, setRevision] = useState<RevisionScheme>(
    parseRevisionScheme(existing?.revision ?? existing?.subject?.revision) ?? DEFAULT_REVISION,
  );
  const [subjectCodeText, setSubjectCodeText] = useState(existing?.subject_code_text ?? "");
  const [academicYear, setAcademicYear] = useState(existing?.academic_year ?? "");
  const [examSession, setExamSession] = useState(existing?.exam_session ?? "");
  const [textContent, setTextContent] = useState(existing?.text_content ?? "");
  const [showContributor, setShowContributor] = useState(existing?.show_contributor ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const years = useMemo(() => academicYearOptions(6), []);
  const isPaper = materialType === "question_paper";
  const isImportant = materialType === "important_questions";

  async function analyse(selected: File) {
    setAnalysing(true);
    setAnalysisError(null);
    setAnalysis(null);
    const form = new FormData();
    form.append("file", selected);
    form.append("courseId", academic.courseId || defaultCourseId);
    try {
      const response = await fetch("/api/analyze-document", { method: "POST", body: form });
      const body = (await response.json()) as Analysis & { error?: string };
      if (!response.ok) {
        setAnalysisError(body.error ?? "The document could not be analysed.");
        return;
      }
      setAnalysis(body);
      const s = body.suggestion;
      const matchedSubject = s.subjectId ? catalog.subjects.find((sub) => sub.id === s.subjectId) : null;
      if (matchedSubject?.revision) {
        const detected = parseRevisionScheme(matchedSubject.revision);
        if (detected) setRevision(detected);
      }
      setAcademic((current) => ({
        courseId: current.courseId,
        branchId: current.branchId || s.branchId || "",
        semesterId: current.semesterId || s.semesterId || "",
        subjectId: current.subjectId || s.subjectId || "",
      }));
      if (!title.trim() && s.title) setTitle(s.title);
      if (!materialType && s.materialType) setMaterialType(s.materialType);
      if (s.materialType === "question_paper") setMaterialType("question_paper");
      else if (s.materialType === "important_questions") setMaterialType("important_questions");
      else if (s.materialType) setMaterialType(s.materialType);
      if (!academicYear && s.academicYear) setAcademicYear(s.academicYear);
      if (!examSession && s.examSession) setExamSession(s.examSession);
      if (!subjectCodeText && s.subjectCode) setSubjectCodeText(s.subjectCode);
    } catch {
      setAnalysisError("The document could not be analysed. Check your connection and try again.");
    } finally {
      setAnalysing(false);
    }
  }

  function chooseFile(selected: File | undefined) {
    setError(null);
    if (!selected) return;
    if (selected.type !== "application/pdf" && !selected.name.toLowerCase().endsWith(".pdf")) {
      setError("Only PDF files are accepted.");
      return;
    }
    if (selected.size > MAX_FILE_SIZE_BYTES) {
      setError(`The file is ${formatBytes(selected.size)}. The limit is 10 MB.`);
      return;
    }
    setFile(selected);
    void analyse(selected);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!user) {
      setError("Please sign in again.");
      return;
    }

    const id = existing?.id ?? randomId();
    const hasFile = Boolean(file) || Boolean(existing?.file_path && !file);

    const parsed = submissionSchema.safeParse({
      id,
      title,
      description,
      materialType,
      courseId: academic.courseId,
      branchId: academic.branchId,
      semesterId: academic.semesterId,
      subjectId: academic.subjectId,
      subjectCodeText,
      academicYear,
      examSession,
      textContent,
      showContributor,
      fileHash: analysis?.file.hash ?? existing?.file_hash ?? "",
      pageCount: analysis?.file.pageCount ?? existing?.page_count ?? undefined,
      analysis: analysis ? (analysis as unknown as Record<string, unknown>) : undefined,
      extractedText: analysis?.textPreview,
      fileName: file?.name ?? existing?.file_name ?? undefined,
      fileSize: file?.size ?? existing?.file_size ?? undefined,
      hasFile,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the form.");
      return;
    }

    setBusy(true);
    const supabase = createClient();
    const filePath = `${user.id}/${id}.pdf`;
    let uploaded = false;

    if (file) {
      const { error: uploadError } = await supabase.storage.from("submissions").upload(filePath, file, {
        contentType: "application/pdf",
        upsert: true,
        cacheControl: "3600",
      });
      if (uploadError) {
        setBusy(false);
        setError("The file could not be uploaded. Check the file and try again.");
        return;
      }
      uploaded = true;
    }

    const chosenSubject = parsed.data.subjectId ? catalog.subjects.find((sub) => sub.id === parsed.data.subjectId) : null;
    const rowRevision = parseRevisionScheme(chosenSubject?.revision) ?? revision;

    const row: Database["public"]["Tables"]["student_submissions"]["Insert"] = {
      id,
      user_id: user.id,
      title: parsed.data.title,
      description: parsed.data.description || null,
      material_type: parsed.data.materialType as Database["public"]["Enums"]["material_type"],
      course_id: parsed.data.courseId,
      revision: rowRevision,
      branch_id: parsed.data.branchId || null,
      applicable_branch_ids: parsed.data.branchId ? null : (chosenSubject?.applicable_branch_ids ?? null),
      semester_id: parsed.data.semesterId,
      subject_id: parsed.data.subjectId || null,
      subject_code_text: parsed.data.subjectCodeText || null,
      academic_year: parsed.data.academicYear || null,
      exam_session: parsed.data.examSession || null,
      text_content: parsed.data.textContent || null,
      show_contributor: parsed.data.showContributor,
      file_path: hasFile ? filePath : null,
      file_name: parsed.data.fileName ?? null,
      file_size: parsed.data.fileSize ?? null,
      mime_type: hasFile ? "application/pdf" : null,
      page_count: parsed.data.pageCount ?? null,
      file_hash: parsed.data.fileHash || null,
      extracted_text: parsed.data.extractedText ?? null,
      analysis: (parsed.data.analysis ?? null) as Database["public"]["Tables"]["student_submissions"]["Insert"]["analysis"],
      status: "pending",
    };

    const result = existing
      ? await supabase.from("student_submissions").update(row).eq("id", existing.id)
      : await supabase.from("student_submissions").insert(row);

    if (result.error) {
      if (uploaded) await supabase.storage.from("submissions").remove([filePath]);
      setBusy(false);
      setError(friendlyError(result.error));
      return;
    }

    setBusy(false);
    toast({
      title: existing ? "Submission updated" : "Submitted for verification",
      description: "Your upload is private until a moderator approves it.",
      variant: "success",
    });
    router.push("/dashboard?tab=uploads");
    router.refresh();
  }

  const confidence = analysis?.suggestion.confidence ?? 0;

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-8 lg:grid-cols-[1fr_340px]" noValidate>
      <div className="space-y-6">
        {error && <Alert variant="error">{error}</Alert>}
        {existing?.status === "needs_correction" && existing.admin_note && (
          <Alert variant="warning" title="Correction requested by a moderator">
            {existing.admin_note}
          </Alert>
        )}

        {/* 1. Document */}
        <Card className="p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-ink">1. Document</h2>
          <p className="mt-1 text-sm text-muted">
            Upload a PDF (up to 10 MB). We extract the text to suggest the right subject and detect duplicates.
          </p>

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              chooseFile(event.dataTransfer.files?.[0]);
            }}
            className={cn(
              "mt-4 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors",
              dragging ? "border-brand bg-brand/5" : "border-line bg-surface-2/50",
            )}
          >
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(event) => chooseFile(event.target.files?.[0])}
              aria-label="Choose a PDF file"
            />
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand/10 text-brand">
              <FileUp className="h-6 w-6" />
            </span>
            <p className="mt-3 text-sm font-medium text-ink">
              {file ? file.name : existing?.file_name ? `${existing.file_name} (uploaded)` : "Drop your PDF here"}
            </p>
            <p className="mt-1 text-xs text-muted">
              {file ? formatBytes(file.size) : "PDF only · maximum 10 MB"}
            </p>
            <div className="mt-4 flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => fileInput.current?.click()}>
                <Upload className="h-4 w-4" />
                {file || existing?.file_name ? "Replace file" : "Choose file"}
              </Button>
              {file && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setFile(null);
                    setAnalysis(null);
                    if (fileInput.current) fileInput.current.value = "";
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Remove
                </Button>
              )}
            </div>
          </div>

          {analysing && (
            <div className="mt-4 flex items-center gap-2 text-sm text-muted" role="status">
              <Spinner /> Reading the document and matching it against the subject catalogue…
            </div>
          )}
          {analysisError && (
            <Alert variant="warning" className="mt-4">
              {analysisError} You can still fill in the details manually.
            </Alert>
          )}

          {analysis && (
            <div className="mt-5 space-y-4">
              {analysis.duplicate.warning && (
                <Alert variant="warning" title="Possible duplicate">
                  {analysis.duplicate.warning} You can still submit if this is a different version.
                </Alert>
              )}

              <div className="rounded-xl border border-line bg-surface-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-ink">Automatic analysis</p>
                  <div className="flex items-center gap-2">
                    <Badge variant={analysis.suggestion.uncertain ? "warning" : "success"}>
                      {analysis.suggestion.uncertain ? "Needs a human check" : "Confident"}
                    </Badge>
                    <span className="font-mono text-xs text-muted">{Math.round(confidence * 100)}%</span>
                  </div>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-line">
                  <div
                    className={cn("h-full rounded-full", analysis.suggestion.uncertain ? "bg-warning" : "bg-success")}
                    style={{ width: `${Math.max(4, Math.round(confidence * 100))}%` }}
                  />
                </div>
                <ul className="mt-3 space-y-1.5 text-sm text-muted">
                  {analysis.suggestion.reasons.map((reason) => (
                    <li key={reason} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
                      {reason}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
                  <Sparkles className="h-3.5 w-3.5" />
                  {analysis.ai.note}
                </p>
              </div>

              {analysis.textPreview && (
                <details className="rounded-xl border border-line p-4">
                  <summary className="cursor-pointer text-sm font-medium text-ink">
                    Extracted text ({analysis.file.pageCount} page{analysis.file.pageCount === 1 ? "" : "s"})
                  </summary>
                  <pre className="mt-3 max-h-56 overflow-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted">
                    {analysis.textPreview}
                  </pre>
                </details>
              )}
            </div>
          )}
        </Card>

        {/* 2. Details */}
        <Card className="p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-ink">2. Details</h2>
          <p className="mt-1 text-sm text-muted">Check what the analysis suggested and correct anything that is wrong.</p>

          <div className="mt-5 space-y-4">
            <Field label="Title" htmlFor="sub-title" required>
              <Input
                id="sub-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
                placeholder="e.g. 3132 Programming in C — Unit 1 to 5 notes"
              />
            </Field>

            <Field label="Material type" htmlFor="sub-type" required>
              <Select id="sub-type" value={materialType} onChange={(event) => setMaterialType(event.target.value)}>
                {MATERIAL_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label} — {type.description}
                  </option>
                ))}
              </Select>
            </Field>

            <AcademicSelects
              catalog={catalog}
              value={academic}
              onChange={(next) => setAcademic(next)}
              revision={revision}
              onRevisionChange={(rev) => {
                setRevision(rev);
                setAcademic((cur) => ({ ...cur, subjectId: "" }));
              }}
              errors={{ semesterId: academic.semesterId ? undefined : "Choose a semester" }}
            />

            {!academic.subjectId && (
              <Field label="Subject code (if not listed)" htmlFor="sub-code" hint="For example 3132. Moderators will link it to the catalogue.">
                <Input
                  id="sub-code"
                  value={subjectCodeText}
                  onChange={(event) => setSubjectCodeText(event.target.value)}
                  maxLength={20}
                  placeholder="3132"
                />
              </Field>
            )}

            {isPaper ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Exam session" htmlFor="sub-session" hint="For example April 2024">
                  <Input
                    id="sub-session"
                    list="exam-sessions"
                    value={examSession}
                    onChange={(event) => setExamSession(event.target.value)}
                    maxLength={60}
                    placeholder="April 2024"
                  />
                  <datalist id="exam-sessions">
                    {EXAM_SESSIONS.map((session) => (
                      <option key={session} value={session} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Academic year" htmlFor="sub-year">
                  <Select id="sub-year" value={academicYear} onChange={(event) => setAcademicYear(event.target.value)}>
                    <option value="">Not specified</option>
                    {years.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            ) : (
              <Field label="Academic year" htmlFor="sub-year">
                <Select id="sub-year" value={academicYear} onChange={(event) => setAcademicYear(event.target.value)}>
                  <option value="">Not specified</option>
                  {years.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </Select>
              </Field>
            )}

            {isImportant && (
              <Field
                label="Questions (optional if you uploaded a PDF)"
                htmlFor="sub-text"
                hint="Write the questions here if you do not have a file. Plain text, one question per line."
              >
                <Textarea
                  id="sub-text"
                  value={textContent}
                  onChange={(event) => setTextContent(event.target.value)}
                  maxLength={20000}
                  className="min-h-[180px]"
                  placeholder={"1. Explain the working of a singly linked list.\n2. Write a C program to reverse a string."}
                />
              </Field>
            )}

            <Field label="Description" htmlFor="sub-description" hint="What does it cover? Any tips for using it?">
              <Textarea
                id="sub-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={4000}
              />
            </Field>

            <label className="flex items-start gap-3 rounded-xl border border-line p-3.5 text-sm">
              <input
                type="checkbox"
                checked={showContributor}
                onChange={(event) => setShowContributor(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
              />
              <span>
                <span className="font-medium text-ink">Show my display name as the contributor</span>
                <span className="mt-0.5 block text-xs text-muted">
                  If unticked, the material is published as “Anonymous”. Your email is never shown.
                </span>
              </span>
            </label>
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="lg" disabled={busy || analysing}>
            {busy ? <Spinner /> : <Upload className="h-4 w-4" />}
            {existing ? "Resubmit for verification" : "Submit for verification"}
          </Button>
          <p className="text-xs text-muted">Up to 10 submissions per hour. You can delete a pending submission from your dashboard.</p>
        </div>
      </div>

      <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Lock className="h-4 w-4 text-brand" /> Private until verified
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Your file is stored in a private folder. Only you and the verification team can open it. It becomes public
            only after a moderator approves it.
          </p>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <FileText className="h-4 w-4 text-brand" /> What to upload
          </h2>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            <li>• Your own notes or notes shared by your teachers</li>
            <li>• Previous year question papers you are allowed to share</li>
            <li>• Lab manuals, formula sheets and revision sets</li>
            <li className="flex items-start gap-1.5 text-warning">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>Do not upload copyrighted textbooks or paid course material.</span>
            </li>
          </ul>
          <p className="mt-3 text-xs text-muted">
            Types: {Object.values(MATERIAL_TYPE_LABELS).join(", ")}.
          </p>
        </Card>
      </aside>
    </form>
  );
}
