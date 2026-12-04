"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CopyCheck,
  ExternalLink,
  FileText,
  History,
  Pencil,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { AcademicSelects, type AcademicValue } from "@/components/academic-selects";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/database.types";
import {
  EXAM_SESSIONS,
  EXAM_TYPES,
  MATERIAL_TYPES,
  MATERIAL_TYPE_LABELS,
  SUBMISSION_STATUS_LABELS,
  academicYearOptions,
} from "@/lib/constants";
import type { Catalog, ModerationLog, Submission } from "@/lib/types";
import { cn, formatBytes, formatDateTime, friendlyError } from "@/lib/utils";

type AnalysisShape = {
  suggestion?: { confidence?: number; uncertain?: boolean; reasons?: string[] };
  duplicate?: { own?: number; others?: number; published?: number; warning?: string | null };
  textPreview?: string;
};

type Json = Database["public"]["Tables"]["student_submissions"]["Insert"]["analysis"];

export function SubmissionReview({
  submission,
  catalog,
  logs,
  onClose,
  onDone,
}: {
  submission: Submission;
  catalog: Catalog;
  logs: ModerationLog[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const analysis = (submission.analysis ?? null) as AnalysisShape | null;
  const years = useMemo(() => academicYearOptions(6), []);

  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<{ own: number; others: number; published: number } | null>(null);
  const [editing, setEditing] = useState(false);

  const [title, setTitle] = useState(submission.title);
  const [description, setDescription] = useState(submission.description ?? "");
  const [materialType, setMaterialType] = useState<string>(submission.material_type);
  const [academic, setAcademic] = useState<AcademicValue>({
    courseId: submission.course_id,
    branchId: submission.branch_id ?? "",
    semesterId: submission.semester_id,
    subjectId: submission.subject_id ?? "",
  });
  const [subjectCode, setSubjectCode] = useState(submission.subject_code_text ?? "");
  const [academicYear, setAcademicYear] = useState(submission.academic_year ?? "");
  const [examSession, setExamSession] = useState(submission.exam_session ?? "");
  const [examType, setExamType] = useState("regular");
  const [adminNote, setAdminNote] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (submission.file_path) {
        const { data, error: urlError } = await supabase.storage
          .from("submissions")
          .createSignedUrl(submission.file_path, 600);
        if (!active) return;
        if (urlError) setFileError("The private file could not be opened.");
        else setSignedUrl(data?.signedUrl ?? null);
      }
      if (submission.file_hash) {
        const { data } = await supabase.rpc("check_duplicate_hash", { p_hash: submission.file_hash });
        if (active && data) setDuplicate(data as { own: number; others: number; published: number });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [submission.file_path, submission.file_hash, supabase]);

  const history = logs.filter((log) => log.target_id === submission.id);
  const confidence = analysis?.suggestion?.confidence;
  const uncertain = analysis?.suggestion?.uncertain ?? true;
  const isPaper = materialType === "question_paper";
  const alreadyApproved = submission.status === "approved";

  async function approve() {
    setError(null);
    setBusy("approve");
    let publicPath: string | null = null;
    try {
      if (submission.file_path) {
        const { data: blob, error: downloadError } = await supabase.storage
          .from("submissions")
          .download(submission.file_path);
        if (downloadError || !blob) throw new Error("The private file could not be read.");
        publicPath = `${new Date().getFullYear()}/${submission.id}.pdf`;
        const { error: uploadError } = await supabase.storage.from("materials").upload(publicPath, blob, {
          contentType: "application/pdf",
          upsert: true,
          cacheControl: "31536000",
        });
        if (uploadError) throw new Error("The document could not be copied to the public library.");
      }

      const examYearMatch = `${examSession} ${academicYear}`.match(/\b((?:19|20)\d{2})\b/);
      const overrides: Record<string, string | null> = {
        title,
        description,
        material_type: materialType,
        course_id: academic.courseId,
        branch_id: academic.branchId || null,
        semester_id: academic.semesterId,
        subject_id: academic.subjectId || null,
        subject_code: subjectCode || null,
        academic_year: academicYear || null,
        exam_session: isPaper ? examSession || null : null,
        exam_type: isPaper ? examType : null,
        exam_year: isPaper && examYearMatch ? examYearMatch[1] : null,
        admin_note: adminNote || null,
      };

      const { error: rpcError } = await supabase.rpc("admin_approve_submission", {
        p_submission_id: submission.id,
        p_overrides: overrides as Json,
        p_public_file_path: publicPath ?? undefined,
      });
      if (rpcError) {
        if (publicPath) await supabase.storage.from("materials").remove([publicPath]);
        throw new Error(friendlyError(rpcError));
      }
      toast({ title: "Approved and published", description: "The contributor has been notified.", variant: "success" });
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Approval failed.");
    } finally {
      setBusy(null);
    }
  }

  async function review(action: "reject" | "request_correction" | "report") {
    if ((action === "reject" || action === "request_correction") && note.trim().length < 5) {
      setError("Add a short note so the student knows what to fix.");
      return;
    }
    setError(null);
    setBusy(action);
    const { error: rpcError } = await supabase.rpc("admin_review_submission", {
      p_submission_id: submission.id,
      p_action: action,
      p_note: note.trim() || undefined,
    });
    setBusy(null);
    if (rpcError) {
      setError(friendlyError(rpcError));
      return;
    }
    toast({ title: "Decision recorded", variant: "success" });
    onDone();
  }

  async function remove() {
    if (!window.confirm("Delete this submission and its private file permanently?")) return;
    setBusy("delete");
    const { error: deleteError } = await supabase.from("student_submissions").delete().eq("id", submission.id);
    if (!deleteError && submission.file_path) {
      await supabase.storage.from("submissions").remove([submission.file_path]);
    }
    setBusy(null);
    if (deleteError) {
      setError(friendlyError(deleteError));
      return;
    }
    toast({ title: "Submission deleted", variant: "success" });
    onDone();
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-5">
        {error && <Alert variant="error">{error}</Alert>}

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={submission.status === "approved" ? "success" : submission.status === "rejected" ? "danger" : "warning"}>
            {SUBMISSION_STATUS_LABELS[submission.status] ?? submission.status}
          </Badge>
          <Badge variant="mono">{MATERIAL_TYPE_LABELS[submission.material_type] ?? submission.material_type}</Badge>
          {submission.semester && <Badge variant="mono">SEM {submission.semester.number}</Badge>}
          {submission.subject ? (
            <Badge variant="mono">{submission.subject.code}</Badge>
          ) : submission.subject_code_text ? (
            <Badge variant="mono">{submission.subject_code_text} (unlinked)</Badge>
          ) : null}
        </div>

        <div>
          <h2 className="text-xl font-bold text-ink">{submission.title}</h2>
          <p className="mt-1 text-sm text-muted">{submission.description || "No description provided."}</p>
          <p className="mt-2 text-xs text-muted">
            Submitted by {submission.author?.display_name ?? "Student"} (@{submission.author?.username ?? "unknown"}) ·{" "}
            {formatDateTime(submission.created_at)}
          </p>
        </div>

        {/* Analysis */}
        <section className="rounded-xl border border-line bg-surface-2 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <FileText className="h-4 w-4 text-brand" /> Automatic analysis
          </h3>
          {analysis?.suggestion ? (
            <>
              <div className="mt-3 flex items-center gap-3">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-line">
                  <div
                    className={cn("h-full rounded-full", uncertain ? "bg-warning" : "bg-success")}
                    style={{ width: `${Math.max(4, Math.round((confidence ?? 0) * 100))}%` }}
                  />
                </div>
                <span className="font-mono text-xs text-muted">{Math.round((confidence ?? 0) * 100)}%</span>
                <Badge variant={uncertain ? "warning" : "success"}>{uncertain ? "Uncertain" : "Confident"}</Badge>
              </div>
              {analysis.suggestion.reasons && analysis.suggestion.reasons.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm text-muted">
                  {analysis.suggestion.reasons.map((reason) => (
                    <li key={reason}>• {reason}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">This submission was not analysed automatically. Check the details manually.</p>
          )}

          {(duplicate || analysis?.duplicate) && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
              {duplicate && duplicate.published + duplicate.others + duplicate.own > 0 ? (
                <>
                  <CopyCheck className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                  <span>
                    Same file hash found in {duplicate.published} published resource(s), {duplicate.others} other
                    submission(s) and {duplicate.own} of this student’s submissions.
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  <span>No duplicate of this file was found.</span>
                </>
              )}
            </div>
          )}
        </section>

        {/* Document */}
        {submission.file_path && (
          <section>
            <h3 className="text-sm font-semibold text-ink">Original document</h3>
            <p className="mt-1 text-xs text-muted">
              {submission.file_name} · {formatBytes(submission.file_size)} · {submission.page_count ?? "?"} pages
            </p>
            {fileError && <Alert variant="error" className="mt-2">{fileError}</Alert>}
            {signedUrl ? (
              <>
                <div className="mt-3 h-[60vh] overflow-hidden rounded-xl border border-line bg-surface-2">
                  <iframe src={signedUrl} title={submission.title} className="h-full w-full" />
                </div>
                <a
                  href={signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
                >
                  Open the private file in a new tab <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </>
            ) : (
              !fileError && <p className="mt-2 text-sm text-muted">Opening the private file…</p>
            )}
          </section>
        )}

        {submission.text_content && (
          <section>
            <h3 className="text-sm font-semibold text-ink">Questions written by the student</h3>
            <div className="mt-2 rounded-xl border border-line p-4 whitespace-pre-line text-sm leading-relaxed text-ink/90">
              {submission.text_content}
            </div>
          </section>
        )}

        {submission.extracted_text && (
          <details className="rounded-xl border border-line p-4">
            <summary className="cursor-pointer text-sm font-semibold text-ink">Extracted text</summary>
            <pre className="mt-3 max-h-72 overflow-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted">
              {submission.extracted_text}
            </pre>
          </details>
        )}

        {/* Edit before approving */}
        {!alreadyApproved && (
          <section className="rounded-xl border border-line p-4">
            <button
              type="button"
              onClick={() => setEditing((value) => !value)}
              className="flex w-full items-center justify-between text-left text-sm font-semibold text-ink"
              aria-expanded={editing}
            >
              <span className="flex items-center gap-2">
                <Pencil className="h-4 w-4 text-brand" /> Edit details before approving
              </span>
              <span className="text-xs text-muted">{editing ? "Hide" : "Show"}</span>
            </button>
            {editing && (
              <div className="mt-4 space-y-4">
                <Field label="Title" htmlFor="ov-title">
                  <Input id="ov-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} />
                </Field>
                <Field label="Description" htmlFor="ov-description">
                  <Textarea id="ov-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} />
                </Field>
                <Field label="Material type" htmlFor="ov-type">
                  <Select id="ov-type" value={materialType} onChange={(event) => setMaterialType(event.target.value)}>
                    {MATERIAL_TYPES.map((type) => (
                      <option key={type.value} value={type.value}>
                        {type.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <AcademicSelects catalog={catalog} value={academic} onChange={setAcademic} />
                {!academic.subjectId && (
                  <Field label="Subject code (unlinked)" htmlFor="ov-code">
                    <Input id="ov-code" value={subjectCode} onChange={(event) => setSubjectCode(event.target.value)} maxLength={20} />
                  </Field>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Academic year" htmlFor="ov-year">
                    <Select id="ov-year" value={academicYear} onChange={(event) => setAcademicYear(event.target.value)}>
                      <option value="">Not specified</option>
                      {years.map((year) => (
                        <option key={year} value={year}>
                          {year}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {isPaper && (
                    <Field label="Exam session" htmlFor="ov-session">
                      <Input
                        id="ov-session"
                        list="admin-exam-sessions"
                        value={examSession}
                        onChange={(event) => setExamSession(event.target.value)}
                        placeholder="April 2024"
                      />
                      <datalist id="admin-exam-sessions">
                        {EXAM_SESSIONS.map((session) => (
                          <option key={session} value={session} />
                        ))}
                      </datalist>
                    </Field>
                  )}
                </div>
                {isPaper && (
                  <Field label="Exam type" htmlFor="ov-exam-type">
                    <Select id="ov-exam-type" value={examType} onChange={(event) => setExamType(event.target.value)}>
                      {EXAM_TYPES.map((type) => (
                        <option key={type.value} value={type.value}>
                          {type.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <Field label="Note for the student (optional)" htmlFor="ov-note">
                  <Input id="ov-note" value={adminNote} onChange={(event) => setAdminNote(event.target.value)} maxLength={500} />
                </Field>
              </div>
            )}
          </section>
        )}

        {/* Audit history */}
        <section>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <History className="h-4 w-4 text-brand" /> Audit history
          </h3>
          {history.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No moderation actions recorded yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
              {history.map((log) => (
                <li key={log.id} className="px-3 py-2.5 text-sm">
                  <span className="font-medium text-ink">{log.action.replace(/_/g, " ")}</span>
                  <span className="text-muted">
                    {" "}
                    by {log.actor?.display_name ?? "System"} · {formatDateTime(log.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Actions */}
      <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
        {!alreadyApproved ? (
          <div className="rounded-xl border border-line bg-surface p-4">
            <h3 className="text-sm font-semibold text-ink">Decision</h3>
            <p className="mt-1 text-xs text-muted">
              Approving copies the document to the public library and publishes it immediately.
            </p>
            <div className="mt-4 space-y-2">
              <Button className="w-full" disabled={busy !== null} onClick={() => void approve()}>
                {busy === "approve" ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />}
                {editing ? "Save changes and approve" : "Approve and publish"}
              </Button>
              <Field label="Note to the student" htmlFor="decision-note" hint="Required when rejecting or requesting a correction">
                <Textarea
                  id="decision-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={2000}
                  className="min-h-[90px]"
                  placeholder="Explain what needs to change…"
                />
              </Field>
              <Button variant="secondary" className="w-full" disabled={busy !== null} onClick={() => void review("request_correction")}>
                {busy === "request_correction" && <Spinner />}
                Request correction
              </Button>
              <Button variant="danger" className="w-full" disabled={busy !== null} onClick={() => void review("reject")}>
                {busy === "reject" && <Spinner />}
                Reject
              </Button>
              <Button variant="ghost" className="w-full" disabled={busy !== null} onClick={() => void review("report")}>
                {busy === "report" ? <Spinner /> : <ShieldAlert className="h-4 w-4" />}
                Report for further review
              </Button>
              <Button variant="ghost" className="w-full text-danger" disabled={busy !== null} onClick={() => void remove()}>
                {busy === "delete" ? <Spinner /> : <Trash2 className="h-4 w-4" />}
                Delete submission
              </Button>
            </div>
          </div>
        ) : (
          <Alert variant="success" title="Already approved">
            This submission has been published. Use the Content tab to hide or delete it.
          </Alert>
        )}

        <div className="rounded-xl border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold text-ink">Checklist</h3>
          <ul className="mt-2 space-y-1.5 text-xs text-muted">
            <li className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
              Is the content relevant to the selected subject and semester?
            </li>
            <li className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
              Is it free of copyrighted textbooks or paid material?
            </li>
            <li className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
              Is the document legible and complete?
            </li>
          </ul>
        </div>

        <Button variant="ghost" className="w-full" onClick={onClose}>
          Close
        </Button>
      </aside>
    </div>
  );
}
