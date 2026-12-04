"use client";

import { SessionLink } from "@/components/session-link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Lock, Send, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { ReportButton } from "@/components/resources/report-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import type { DoubtAnswer, DoubtQuestion } from "@/lib/types";
import { cn, friendlyError, formatDateTime } from "@/lib/utils";
import { answerSchema } from "@/lib/validations";

export function DoubtThread({ question, initialAnswers }: { question: DoubtQuestion; initialAnswers: DoubtAnswer[] }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [answers, setAnswers] = useState<DoubtAnswer[]>(initialAnswers);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolved, setResolved] = useState(question.is_resolved);
  const [acceptedId, setAcceptedId] = useState(question.accepted_answer_id);

  const isOwner = user?.id === question.user_id;
  const canAnswer = Boolean(user) && !question.is_locked && !question.is_hidden;

  useEffect(() => {
    const channel = supabase
      .channel(`doubt:${question.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "doubt_answers", filter: `question_id=eq.${question.id}` },
        async (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as DoubtAnswer;
            if (row.is_hidden) return;
            const { data: author } = await supabase
              .from("profiles")
              .select("id, username, display_name")
              .eq("id", row.user_id)
              .maybeSingle();
            setAnswers((current) => (current.some((a) => a.id === row.id) ? current : [...current, { ...row, author: author ?? null }]));
          } else if (payload.eventType === "UPDATE") {
            const row = payload.new as DoubtAnswer;
            setAnswers((current) =>
              row.is_hidden ? current.filter((a) => a.id !== row.id) : current.map((a) => (a.id === row.id ? { ...a, ...row } : a)),
            );
            if (row.is_accepted) {
              setResolved(true);
              setAcceptedId(row.id);
            }
          } else if (payload.eventType === "DELETE") {
            const row = payload.old as { id: string };
            setAnswers((current) => current.filter((a) => a.id !== row.id));
          }
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [question.id, supabase]);

  // Count one view per visit.
  useEffect(() => {
    void supabase.rpc("increment_doubt_view", { p_question_id: question.id });
  }, [question.id, supabase]);

  async function submitAnswer(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = answerSchema.safeParse({ body: draft });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Write your answer.");
      return;
    }
    if (!user) return;
    setBusy(true);
    const { data, error: insertError } = await supabase
      .from("doubt_answers")
      .insert({ question_id: question.id, user_id: user.id, body: parsed.data.body })
      .select("*, author:profiles!doubt_answers_user_id_fkey(id, username, display_name)")
      .single();
    setBusy(false);
    if (insertError || !data) {
      setError(friendlyError(insertError));
      return;
    }
    const saved = data as unknown as DoubtAnswer;
    setAnswers((current) => (current.some((a) => a.id === saved.id) ? current : [...current, saved]));
    setDraft("");
    toast({ title: "Answer posted", variant: "success" });
  }

  async function accept(answerId: string) {
    const { error: rpcError } = await supabase.rpc("accept_doubt_answer", { p_answer_id: answerId });
    if (rpcError) {
      toast({ title: "Could not mark the answer", description: friendlyError(rpcError), variant: "error" });
      return;
    }
    setResolved(true);
    setAcceptedId(answerId);
    setAnswers((current) => current.map((a) => ({ ...a, is_accepted: a.id === answerId })));
    toast({ title: "Best answer selected", variant: "success" });
  }

  async function deleteQuestion() {
    if (!window.confirm("Delete this question and all its answers? This cannot be undone.")) return;
    const { error: deleteError } = await supabase.from("doubt_questions").delete().eq("id", question.id);
    if (deleteError) {
      toast({ title: "Could not delete the question", description: friendlyError(deleteError), variant: "error" });
      return;
    }
    router.push("/doubts");
    router.refresh();
  }

  const ordered = useMemo(
    () => [...answers].sort((a, b) => Number(b.is_accepted) - Number(a.is_accepted) || a.created_at.localeCompare(b.created_at)),
    [answers],
  );

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {resolved ? (
            <Badge variant="success">
              <CheckCircle2 className="h-3 w-3" /> Solved
            </Badge>
          ) : (
            <Badge variant="warning">Open</Badge>
          )}
          {question.subject && <Badge variant="mono">{question.subject.code} · {question.subject.name}</Badge>}
          {question.semester && <Badge variant="mono">SEM {question.semester.number}</Badge>}
          {question.branch && <Badge variant="mono">{question.branch.code}</Badge>}
          {question.is_locked && (
            <Badge variant="neutral">
              <Lock className="h-3 w-3" /> Closed
            </Badge>
          )}
        </div>

        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink sm:text-3xl">{question.title}</h1>
        <div className="mt-3 flex items-center gap-3 text-sm text-muted">
          <Avatar name={question.author?.display_name} size="sm" />
          <span>{question.author?.display_name ?? "Student"}</span>
          <span>·</span>
          <time dateTime={question.created_at}>{formatDateTime(question.created_at)}</time>
        </div>
        <div className="mt-5 rounded-2xl border border-line bg-surface p-5 whitespace-pre-line leading-relaxed text-ink/90">
          {question.body}
        </div>

        <div className="mt-3 flex items-center gap-1">
          {!isOwner && <ReportButton targetType="doubt_question" targetId={question.id} variant="ghost" label="Report" />}
          {isOwner && (
            <Button variant="ghost" size="sm" onClick={() => void deleteQuestion()} className="text-danger">
              <Trash2 className="h-4 w-4" />
              Delete question
            </Button>
          )}
        </div>

        <h2 className="mt-8 text-lg font-semibold text-ink">
          {ordered.length === 1 ? "1 answer" : `${ordered.length} answers`}
        </h2>

        <div className="mt-4 space-y-4">
          {ordered.map((answer) => (
            <div
              key={answer.id}
              className={cn(
                "rounded-2xl border p-5",
                answer.is_accepted || answer.id === acceptedId ? "border-success/50 bg-success/5" : "border-line bg-surface",
              )}
            >
              {(answer.is_accepted || answer.id === acceptedId) && (
                <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-success">
                  <CheckCircle2 className="h-4 w-4" /> Best answer
                </p>
              )}
              <div className="flex items-center gap-3 text-sm text-muted">
                <Avatar name={answer.author?.display_name} size="sm" />
                <span className="text-ink/80">{answer.author?.display_name ?? "Student"}</span>
                <span>·</span>
                <time dateTime={answer.created_at}>{formatDateTime(answer.created_at)}</time>
              </div>
              <div className="mt-3 whitespace-pre-line leading-relaxed text-ink/90">{answer.body}</div>
              <div className="mt-3 flex items-center gap-1">
                {isOwner && !resolved && (
                  <Button variant="secondary" size="sm" onClick={() => void accept(answer.id)}>
                    <CheckCircle2 className="h-4 w-4" />
                    Mark as best answer
                  </Button>
                )}
                {user && user.id !== answer.user_id && (
                  <ReportButton targetType="doubt_answer" targetId={answer.id} variant="ghost" label="Report" />
                )}
              </div>
            </div>
          ))}
          {ordered.length === 0 && <p className="text-sm text-muted">No answers yet. Be the first to help.</p>}
        </div>

        {canAnswer ? (
          <form onSubmit={(event) => void submitAnswer(event)} className="mt-8 space-y-3">
            <h3 className="text-base font-semibold text-ink">Your answer</h3>
            {error && <Alert variant="error">{error}</Alert>}
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={8000}
              placeholder="Explain the solution step by step…"
              aria-label="Your answer"
              className="min-h-[150px]"
            />
            <Button type="submit" disabled={busy || !draft.trim()}>
              {busy ? <Spinner /> : <Send className="h-4 w-4" />}
              Post answer
            </Button>
          </form>
        ) : question.is_locked ? (
          <Alert variant="info" className="mt-8">
            This question is closed and no longer accepts answers.
          </Alert>
        ) : (
          <Alert variant="info" className="mt-8">
            <SessionLink href={`/login?next=/doubts/${question.id}`} className="font-medium text-brand hover:underline">
              Sign in
            </SessionLink>{" "}
            to post an answer.
          </Alert>
        )}
      </div>

      <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
        <div className="rounded-2xl border border-line bg-surface p-5">
          <h2 className="text-sm font-semibold text-ink">Details</h2>
          <dl className="mt-3 space-y-2.5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Asked</dt>
              <dd className="font-medium text-ink">{formatDateTime(question.created_at)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Views</dt>
              <dd className="font-medium text-ink">{question.view_count + 1}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Answers</dt>
              <dd className="font-medium text-ink">{ordered.length}</dd>
            </div>
          </dl>
          <p className="mt-4 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            Answers with several reports are hidden automatically until a moderator reviews them. Be kind and stay on
            topic.
          </p>
        </div>
      </aside>
    </div>
  );
}
