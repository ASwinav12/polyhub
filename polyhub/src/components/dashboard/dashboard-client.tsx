"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { SessionButton, SessionLink } from "@/components/session-link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Bell,
  Bookmark,
  BookOpen,
  CheckCheck,
  Download,
  FileText,
  HelpCircle,
  Lock,
  Mail,
  Pencil,
  Settings,
  ShieldAlert,
  Trash2,
  UserX,
  Video,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { ScrollReveal, StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import { createEmailFlowClient } from "@/lib/supabase/email-flow";
import type { DashboardData } from "@/lib/queries";
import { SUBMISSION_STATUS_LABELS, ROLE_LABELS } from "@/lib/constants";
import type { Catalog, Profile } from "@/lib/types";
import { cn, friendlyError, formatDate, formatDateTime } from "@/lib/utils";
import { profileSchema } from "@/lib/validations";

type BookmarkRow = DashboardData["bookmarks"][number];
type DownloadRow = DashboardData["downloads"][number];

const TABS = [
  { id: "overview", label: "Overview", icon: BookOpen },
  { id: "uploads", label: "Uploads", icon: FileText },
  { id: "saved", label: "Saved", icon: Bookmark },
  { id: "downloads", label: "Downloads", icon: Download },
  { id: "doubts", label: "Doubts", icon: HelpCircle },
  { id: "videos", label: "Videos", icon: Video },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

type TabId = (typeof TABS)[number]["id"];

const STATUS_VARIANT: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  approved: "success",
  pending: "warning",
  needs_correction: "warning",
  rejected: "danger",
  reported: "neutral",
};

function statusVariant(status: string) {
  return STATUS_VARIANT[status] ?? "neutral";
}

export function DashboardClient({
  profile,
  role,
  catalog,
  data,
  blockedUsers,
  deniedAdmin,
}: {
  profile: Profile;
  role: string;
  catalog: Catalog;
  data: DashboardData;
  blockedUsers: { id: string; username: string; display_name: string }[];
  deniedAdmin: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, refresh } = useAuth();
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);

  const requested = searchParams.get("tab") as TabId | null;
  const active: TabId = TABS.some((tab) => tab.id === requested) ? (requested as TabId) : "overview";
  // Set by /auth/confirm after the first of the two e-mail-change links.
  const emailChangePending = searchParams.get("notice") === "email_change_pending";

  const [busyId, setBusyId] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(blockedUsers);

  // Settings form state
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [courseId, setCourseId] = useState(profile.course_id ?? "");
  const [branchId, setBranchId] = useState(profile.branch_id ?? "");
  const [semester, setSemester] = useState(profile.semester ? String(profile.semester) : "");
  const [showOnline, setShowOnline] = useState(profile.show_online);
  const [saving, setSaving] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deletionRequest, setDeletionRequest] = useState(data.deletionRequest);

  const branches = useMemo(() => catalog.branches.filter((b) => b.course_id === courseId), [catalog.branches, courseId]);

  const unread = data.notifications.filter((notification) => !notification.is_read).length;
  const approvedCount = data.submissions.filter((submission) => submission.status === "approved").length;

  function setTab(tab: TabId) {
    router.replace(tab === "overview" ? "/dashboard" : `/dashboard?tab=${tab}`, { scroll: false });
  }

  async function deleteSubmission(id: string, filePath: string | null) {
    if (!window.confirm("Delete this submission? This cannot be undone.")) return;
    setBusyId(id);
    const { error } = await supabase.from("student_submissions").delete().eq("id", id);
    if (!error && filePath) await supabase.storage.from("submissions").remove([filePath]);
    setBusyId(null);
    if (error) {
      toast({ title: "Could not delete the submission", description: friendlyError(error), variant: "error" });
      return;
    }
    toast({ title: "Submission deleted", variant: "success" });
    router.refresh();
  }

  async function removeBookmark(id: string) {
    setBusyId(id);
    const { error } = await supabase.from("bookmarks").delete().eq("id", id);
    setBusyId(null);
    if (error) {
      toast({ title: "Could not remove the bookmark", description: friendlyError(error), variant: "error" });
      return;
    }
    router.refresh();
  }

  async function deleteVideo(id: string) {
    if (!window.confirm("Delete this video submission?")) return;
    setBusyId(id);
    const { error } = await supabase.from("educational_videos").delete().eq("id", id);
    setBusyId(null);
    if (error) {
      toast({ title: "Could not delete the video", description: friendlyError(error), variant: "error" });
      return;
    }
    toast({ title: "Video removed", variant: "success" });
    router.refresh();
  }

  async function markAllRead() {
    const { error } = await supabase.rpc("mark_all_notifications_read");
    if (error) {
      toast({ title: "Could not update notifications", description: friendlyError(error), variant: "error" });
      return;
    }
    router.refresh();
  }

  async function markRead(id: string) {
    await supabase.from("user_notifications").update({ is_read: true }).eq("id", id);
    router.refresh();
  }

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    const parsed = profileSchema.safeParse({ displayName, courseId, branchId, semester, showOnline });
    if (!parsed.success) {
      toast({ title: parsed.error.issues[0]?.message ?? "Check the form", variant: "error" });
      return;
    }
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({
        display_name: parsed.data.displayName,
        course_id: parsed.data.courseId || null,
        branch_id: parsed.data.branchId || null,
        semester: parsed.data.semester ? Number(parsed.data.semester) : null,
        show_online: parsed.data.showOnline,
      })
      .eq("id", profile.id);
    setSaving(false);
    if (error) {
      toast({ title: "Could not save your profile", description: friendlyError(error), variant: "error" });
      return;
    }
    toast({ title: "Profile updated", variant: "success" });
    await refresh();
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword.length < 8) {
      toast({ title: "Use at least 8 characters", variant: "error" });
      return;
    }
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSaving(false);
    if (error) {
      toast({ title: "Could not change the password", description: friendlyError(error), variant: "error" });
      return;
    }
    setNewPassword("");
    toast({ title: "Password changed", variant: "success" });
  }

  async function changeEmail(event: React.FormEvent) {
    event.preventDefault();
    const email = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast({ title: "Enter a valid email address", variant: "error" });
      return;
    }
    setSaving(true);
    // The confirmation links must carry a token hash that /auth/confirm can
    // verify in any browser, so this request is sent without a PKCE challenge
    // (see lib/supabase/email-flow.ts). It needs the current session.
    const { data: current } = await supabase.auth.getSession();
    const auth = createEmailFlowClient();
    if (current.session) await auth.auth.setSession(current.session);
    const { error } = current.session
      ? await auth.auth.updateUser(
          { email },
          { emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent("/dashboard?tab=settings")}` },
        )
      : { error: new Error("Your session has expired. Please sign in again.") };
    setSaving(false);
    if (error) {
      const description = /rate limit|too many/i.test(error.message)
        ? "Too many emails have been sent recently. Please wait and try again."
        : "Check the address and try again. If it is already in use, choose another one.";
      toast({ title: "Could not start the email change", description, variant: "error" });
      return;
    }
    setNewEmail("");
    toast({
      title: "Confirmation sent",
      description: "Open the link sent to your new address, and the one sent to your current address if both are required. The change takes effect once they are confirmed.",
      variant: "success",
    });
  }

  async function unblock(id: string) {
    const { error } = await supabase.from("blocked_users").delete().eq("blocked_id", id);
    if (error) {
      toast({ title: "Could not unblock", description: friendlyError(error), variant: "error" });
      return;
    }
    setBlocked((current) => current.filter((user) => user.id !== id));
    toast({ title: "User unblocked", variant: "success" });
  }

  async function requestDeletion() {
    if (!window.confirm("Request deletion of your account and personal data? An administrator will process it.")) return;
    setSaving(true);
    const { error } = await supabase.rpc("request_account_deletion", { p_reason: deleteReason.trim() || undefined });
    setSaving(false);
    if (error) {
      toast({ title: "Could not submit the request", description: friendlyError(error), variant: "error" });
      return;
    }
    setDeletionRequest({
      id: "pending",
      user_id: profile.id,
      user_label: null,
      reason: deleteReason.trim() || null,
      status: "pending",
      requested_at: new Date().toISOString(),
      processed_at: null,
      processed_by: null,
      admin_note: null,
    });
    toast({ title: "Deletion request submitted", description: "An administrator will process it.", variant: "success" });
  }

  async function cancelDeletion() {
    setSaving(true);
    const { error } = await supabase.rpc("cancel_account_deletion");
    setSaving(false);
    if (error) {
      toast({ title: "Could not cancel the request", description: friendlyError(error), variant: "error" });
      return;
    }
    setDeletionRequest(null);
    toast({ title: "Deletion request cancelled", variant: "success" });
  }

  const stats = [
    { label: "Uploads", value: data.submissions.length, hint: `${approvedCount} published` },
    { label: "Saved", value: data.bookmarks.length, hint: "bookmarked items" },
    { label: "Downloads", value: data.downloads.length, hint: "recent downloads" },
    { label: "Doubts", value: data.doubts.length, hint: `${data.answers.length} answers given` },
  ];

  return (
    <div className="container-page py-8 sm:py-10">
      {deniedAdmin && (
        <Alert variant="warning" title="Admin area" className="mb-6">
          <span className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4" /> Your account does not have administrator permissions.
          </span>
        </Alert>
      )}
      {profile.is_suspended && (
        <Alert variant="error" title="Account suspended" className="mb-6">
          You can read the library, but uploading, chatting and posting are disabled. Contact an administrator if you think
          this is a mistake.
        </Alert>
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <Avatar name={profile.display_name} size="lg" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">{profile.display_name}</h1>
            <p className="font-mono text-sm text-muted">
              @{profile.username} · {ROLE_LABELS[role] ?? "Student"}
            </p>
          </div>
        </div>
        <SessionButton href="/contribute">Upload material</SessionButton>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[220px_1fr]">
        <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Dashboard sections">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTab(tab.id)}
                aria-current={active === tab.id ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                  active === tab.id ? "bg-surface-2 text-ink" : "text-muted hover:bg-surface-2/60 hover:text-ink",
                )}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
                {tab.id === "notifications" && unread > 0 && <Badge variant="brand">{unread}</Badge>}
              </button>
            );
          })}
        </nav>

        <ScrollReveal key={active} className="min-w-0">
          {active === "overview" && (
            <div className="space-y-6">
              <StaggerGroup columns={4} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {stats.map((stat) => (
                  <StaggerItem key={stat.label} className="h-full">
                    <Card className="h-full p-5">
                      <p className="text-xs text-muted">{stat.label}</p>
                      <p className="mt-1 font-display text-3xl font-bold text-ink">{stat.value}</p>
                      <p className="mt-1 text-xs text-muted">{stat.hint}</p>
                    </Card>
                  </StaggerItem>
                ))}
              </StaggerGroup>

              <Card className="p-5">
                <h2 className="text-base font-semibold text-ink">Recent activity</h2>
                {data.notifications.length === 0 ? (
                  <p className="mt-3 text-sm text-muted">Nothing yet. Upload a material or ask a doubt to get started.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line">
                    {data.notifications.slice(0, 5).map((notification) => (
                      <li key={notification.id} className="flex items-start gap-3 py-3">
                        <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", notification.is_read ? "bg-line" : "bg-brand")} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-ink">{notification.title}</p>
                          {notification.body && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{notification.body}</p>}
                          <p className="mt-1 text-xs text-muted">{formatDateTime(notification.created_at)}</p>
                        </div>
                        {notification.link && (
                          <Link href={notification.link} className="shrink-0 text-sm font-medium text-brand hover:underline">
                            Open
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}

          {active === "uploads" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-ink">Your uploads</h2>
                <SessionLink href="/contribute" className={buttonClasses({ variant: "secondary", size: "sm" })}>
                  New upload
                </SessionLink>
              </div>
              {data.submissions.length === 0 ? (
                <EmptyState
                  icon={<FileText className="h-6 w-6" />}
                  title="You have not uploaded anything yet"
                  description="Share notes, a question paper or an important questions list."
                  action={
                    <SessionLink href="/contribute" className={buttonClasses()}>
                      Upload material
                    </SessionLink>
                  }
                />
              ) : (
                <StaggerGroup columns={1} className="space-y-4">
                  {data.submissions.map((submission) => (
                    <StaggerItem key={submission.id}>
                      <Card className="p-5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={statusVariant(submission.status)}>
                            {SUBMISSION_STATUS_LABELS[submission.status] ?? submission.status}
                          </Badge>
                          {submission.semester && <Badge variant="mono">SEM {submission.semester.number}</Badge>}
                          {submission.subject && <Badge variant="mono">{submission.subject.code}</Badge>}
                          {submission.branch && <Badge variant="mono">{submission.branch.code}</Badge>}
                        </div>
                        <h3 className="mt-3 text-base font-semibold text-ink">{submission.title}</h3>
                        {submission.description && <p className="mt-1 line-clamp-2 text-sm text-muted">{submission.description}</p>}
                        {submission.admin_note && (
                          <p className="mt-3 rounded-xl border border-line bg-surface-2 p-3 text-sm text-muted">
                            <strong className="text-ink">Moderator note:</strong> {submission.admin_note}
                          </p>
                        )}
                        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted">
                          <span>Submitted {formatDate(submission.created_at)}</span>
                          {submission.file_name && <span>· {submission.file_name}</span>}
                          {submission.published_kind && submission.published_id && (
                            <Link
                              href={`${
                                submission.published_kind === "paper"
                                  ? "/question-papers"
                                  : submission.published_kind === "important_question"
                                    ? "/important-questions"
                                    : "/materials"
                              }/${submission.published_id}`}
                              className="font-medium text-brand hover:underline"
                            >
                              View published page
                            </Link>
                          )}
                        </div>
                        {(submission.status === "pending" || submission.status === "needs_correction") && (
                          <div className="mt-3 flex items-center gap-2">
                            <SessionLink href={`/contribute?edit=${submission.id}`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </SessionLink>
                            <Button
                              variant="danger"
                              size="sm"
                              disabled={busyId === submission.id}
                              onClick={() => void deleteSubmission(submission.id, submission.file_path)}
                            >
                              {busyId === submission.id ? <Spinner /> : <Trash2 className="h-3.5 w-3.5" />}
                              Delete
                            </Button>
                          </div>
                        )}
                      </Card>
                    </StaggerItem>
                  ))}
                </StaggerGroup>
              )}
            </div>
          )}

          {active === "saved" && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-ink">Saved items</h2>
              {data.bookmarks.length === 0 ? (
                <EmptyState
                  icon={<Bookmark className="h-6 w-6" />}
                  title="Nothing saved yet"
                  description="Use the bookmark button on any material, paper or video."
                />
              ) : (
                <StaggerGroup columns={1} className="space-y-4">
                  {data.bookmarks.map((bookmark: BookmarkRow) => {
                    const item = bookmark.material ?? bookmark.paper ?? bookmark.important_question;
                    const video = bookmark.video;
                    const href = bookmark.material
                      ? `/materials/${bookmark.material.id}`
                      : bookmark.paper
                        ? `/question-papers/${bookmark.paper.id}`
                        : bookmark.important_question
                          ? `/important-questions/${bookmark.important_question.id}`
                          : video
                            ? `/videos/${video.id}`
                            : null;
                    const title = item?.title ?? video?.title ?? "Removed item";
                    return (
                    <StaggerItem key={bookmark.id}>
                      <Card className="flex items-center justify-between gap-4 p-4">
                        <div className="min-w-0">
                          {href ? (
                            <Link href={href} className="block truncate text-sm font-medium text-ink hover:text-brand">
                              {title}
                            </Link>
                          ) : (
                            <p className="truncate text-sm font-medium text-muted">{title}</p>
                          )}
                          <p className="mt-0.5 text-xs text-muted">
                            {bookmark.material ? "Study material" : bookmark.paper ? "Question paper" : bookmark.important_question ? "Important questions" : "Video"} · Saved{" "}
                            {formatDate(bookmark.created_at)}
                          </p>
                        </div>
                        <Button variant="ghost" size="sm" disabled={busyId === bookmark.id} onClick={() => void removeBookmark(bookmark.id)}>
                          <Trash2 className="h-4 w-4" />
                          Remove
                        </Button>
                      </Card>
                    </StaggerItem>
                    );
                  })}
                </StaggerGroup>
              )}
            </div>
          )}

          {active === "downloads" && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-ink">Download history</h2>
              {data.downloads.length === 0 ? (
                <EmptyState
                  icon={<Download className="h-6 w-6" />}
                  title="No downloads yet"
                  description="Documents you download while signed in appear here."
                />
              ) : (
                <StaggerGroup columns={1} className="space-y-4">
                  {data.downloads.map((record: DownloadRow) => {
                    const item = record.material ?? record.paper ?? record.important_question;
                    const href = record.material
                      ? `/materials/${record.material.id}`
                      : record.paper
                        ? `/question-papers/${record.paper.id}`
                        : record.important_question
                          ? `/important-questions/${record.important_question.id}`
                          : null;
                    return (
                    <StaggerItem key={record.id}>
                      <Card className="flex items-center justify-between gap-4 p-4">
                        <div className="min-w-0">
                          {item && href ? (
                            <Link href={href} className="block truncate text-sm font-medium text-ink hover:text-brand">
                              {item.title}
                            </Link>
                          ) : (
                            <p className="truncate text-sm text-muted">Removed item</p>
                          )}
                          <p className="mt-0.5 text-xs text-muted">
                            {record.material ? "Study material" : record.paper ? "Question paper" : "Important questions"} · {formatDateTime(record.created_at)}
                          </p>
                        </div>
                      </Card>
                    </StaggerItem>
                    );
                  })}
                </StaggerGroup>
              )}
            </div>
          )}

          {active === "doubts" && (
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-ink">Your questions</h2>
                {data.doubts.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">You have not asked any doubts yet.</p>
                ) : (
                  <div className="mt-3 space-y-3">
                    <StaggerGroup columns={1} className="space-y-4">
                      {data.doubts.map((doubt) => (
                        <StaggerItem key={doubt.id}>
                          <Card className="p-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant={doubt.is_resolved ? "success" : "warning"}>{doubt.is_resolved ? "Solved" : "Open"}</Badge>
                              <span className="text-xs text-muted">{doubt.answer_count ?? 0} answers</span>
                            </div>
                            <SessionLink href={`/doubts/${doubt.id}`} className="mt-2 block text-sm font-medium text-ink hover:text-brand">
                              {doubt.title}
                            </SessionLink>
                          </Card>
                        </StaggerItem>
                      ))}
                    </StaggerGroup>
                  </div>
                )}
              </div>

              <div>
                <h2 className="text-lg font-semibold text-ink">Your answers</h2>
                {data.answers.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">You have not answered any doubts yet.</p>
                ) : (
                  <div className="mt-3 space-y-3">
                    <StaggerGroup columns={1} className="space-y-4">
                      {data.answers.map((answer) => (
                        <StaggerItem key={answer.id}>
                          <Card className="p-4">
                            {answer.question ? (
                              <SessionLink href={`/doubts/${answer.question.id}`} className="block text-sm font-medium text-ink hover:text-brand">
                                {answer.question.title}
                              </SessionLink>
                            ) : (
                              <p className="text-sm text-muted">Question removed</p>
                            )}
                            <p className="mt-1.5 line-clamp-2 text-sm text-muted">{answer.body}</p>
                            <p className="mt-1.5 text-xs text-muted">
                              {formatDateTime(answer.created_at)}
                              {answer.is_accepted ? " · marked as best answer" : ""}
                            </p>
                          </Card>
                        </StaggerItem>
                      ))}
                    </StaggerGroup>
                  </div>
                )}
              </div>
            </div>
          )}

          {active === "videos" && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-ink">Your video submissions</h2>
              {data.videos.length === 0 ? (
                <EmptyState
                  icon={<Video className="h-6 w-6" />}
                  title="No videos submitted"
                  description="Recommend a YouTube lesson from the Video Learning Hub."
                  action={
                    <Link href="/videos" className={buttonClasses({ variant: "secondary" })}>
                      Open the video hub
                    </Link>
                  }
                />
              ) : (
                <StaggerGroup columns={1} className="space-y-4">
                  {data.videos.map((video) => (
                    <StaggerItem key={video.id}>
                      <Card className="flex items-center justify-between gap-4 p-4">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Badge variant={video.status === "approved" ? "success" : video.status === "rejected" ? "danger" : "warning"}>
                              {video.status}
                            </Badge>
                            {video.subject && <Badge variant="mono">{video.subject.code}</Badge>}
                          </div>
                          <p className="mt-2 truncate text-sm font-medium text-ink">{video.title}</p>
                          {video.admin_note && <p className="mt-1 text-xs text-muted">Moderator note: {video.admin_note}</p>}
                        </div>
                        {video.status === "pending" && (
                          <Button variant="danger" size="sm" disabled={busyId === video.id} onClick={() => void deleteVideo(video.id)}>
                            <Trash2 className="h-4 w-4" />
                            Delete
                          </Button>
                        )}
                      </Card>
                    </StaggerItem>
                  ))}
                </StaggerGroup>
              )}
            </div>
          )}

          {active === "notifications" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-ink">Notifications</h2>
                {unread > 0 && (
                  <Button variant="secondary" size="sm" onClick={() => void markAllRead()}>
                    <CheckCheck className="h-4 w-4" />
                    Mark all read
                  </Button>
                )}
              </div>
              {data.notifications.length === 0 ? (
                <EmptyState icon={<Bell className="h-6 w-6" />} title="No notifications" description="Updates about your uploads and doubts appear here." />
              ) : (
                <StaggerGroup columns={1} className="space-y-4">
                  {data.notifications.map((notification) => (
                    <StaggerItem key={notification.id}>
                      <Card className={cn("p-4", !notification.is_read && "border-brand/40")}>
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-ink">{notification.title}</p>
                            {notification.body && <p className="mt-0.5 text-sm text-muted">{notification.body}</p>}
                            <p className="mt-1 text-xs text-muted">{formatDateTime(notification.created_at)}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {notification.link && (
                              <Link href={notification.link} className="text-sm font-medium text-brand hover:underline" onClick={() => void markRead(notification.id)}>
                                Open
                              </Link>
                            )}
                            {!notification.is_read && (
                              <button type="button" onClick={() => void markRead(notification.id)} className="text-xs text-muted hover:text-ink">
                                Mark read
                              </button>
                            )}
                          </div>
                        </div>
                      </Card>
                    </StaggerItem>
                  ))}
                </StaggerGroup>
              )}
            </div>
          )}

          {active === "settings" && (
            <div className="space-y-6">
              {emailChangePending && (
                <Alert variant="info" title="One confirmation link is done">
                  Open the link sent to the other address to finish changing your email.
                </Alert>
              )}
              <Card className="p-5">
                <h2 className="text-base font-semibold text-ink">Profile</h2>
                <form onSubmit={(event) => void saveProfile(event)} className="mt-4 space-y-4">
                  <Field label="Display name" htmlFor="profile-name" required>
                    <Input id="profile-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Course" htmlFor="profile-course">
                      <Select
                        id="profile-course"
                        value={courseId}
                        onChange={(event) => {
                          setCourseId(event.target.value);
                          setBranchId("");
                        }}
                      >
                        <option value="">Not set</option>
                        {catalog.courses.map((course) => (
                          <option key={course.id} value={course.id}>
                            {course.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Branch" htmlFor="profile-branch">
                      <Select id="profile-branch" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                        <option value="">Not set</option>
                        {branches.map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Semester" htmlFor="profile-semester">
                      <Select id="profile-semester" value={semester} onChange={(event) => setSemester(event.target.value)}>
                        <option value="">Not set</option>
                        {[1, 2, 3, 4, 5, 6].map((number) => (
                          <option key={number} value={number}>
                            Semester {number}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <label className="flex items-start gap-3 rounded-xl border border-line p-3.5 text-sm">
                    <input
                      type="checkbox"
                      checked={showOnline}
                      onChange={(event) => setShowOnline(event.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
                    />
                    <span>
                      <span className="font-medium text-ink">Allow others to see when I am online</span>
                      <span className="mt-0.5 block text-xs text-muted">
                        Discussion rooms always show only the number of members online. This setting is reserved for
                        future presence features and defaults to off.
                      </span>
                    </span>
                  </label>
                  <Button type="submit" disabled={saving}>
                    {saving && <Spinner />}
                    Save profile
                  </Button>
                </form>
              </Card>

              <Card className="p-5">
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <Lock className="h-4 w-4 text-brand" /> Change password
                </h2>
                <form onSubmit={(event) => void changePassword(event)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Field label="New password" htmlFor="dash-password" hint="At least 8 characters" className="flex-1">
                    <Input
                      id="dash-password"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                    />
                  </Field>
                  <Button type="submit" variant="secondary" disabled={saving || !newPassword}>
                    Update password
                  </Button>
                </form>
              </Card>

              <Card className="p-5">
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <Mail className="h-4 w-4 text-brand" /> Change email
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Your current address is <span className="font-medium text-ink">{user?.email}</span>. A confirmation link is sent
                  before the change takes effect.
                </p>
                <form onSubmit={(event) => void changeEmail(event)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Field label="New email" htmlFor="dash-email" className="flex-1">
                    <Input
                      id="dash-email"
                      type="email"
                      autoComplete="email"
                      value={newEmail}
                      onChange={(event) => setNewEmail(event.target.value)}
                      placeholder="you@example.com"
                    />
                  </Field>
                  <Button type="submit" variant="secondary" disabled={saving || !newEmail.trim()}>
                    Send confirmation
                  </Button>
                </form>
              </Card>

              <Card className="p-5">
                <h2 className="text-base font-semibold text-ink">Blocked users</h2>
                <p className="mt-1 text-sm text-muted">Messages from blocked users are hidden for you everywhere.</p>
                {blocked.length === 0 ? (
                  <p className="mt-3 text-sm text-muted">You have not blocked anyone.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line">
                    {blocked.map((user) => (
                      <li key={user.id} className="flex items-center justify-between py-2.5">
                        <span className="text-sm text-ink">{user.display_name}</span>
                        <Button variant="ghost" size="sm" onClick={() => void unblock(user.id)}>
                          Unblock
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card className="border-danger/30 p-5">
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <UserX className="h-4 w-4 text-danger" /> Delete account
                </h2>
                {deletionRequest && deletionRequest.status === "pending" ? (
                  <div className="mt-3 space-y-3">
                    <Alert variant="warning" title="Deletion request pending">
                      Requested on {formatDate(deletionRequest.requested_at)}. An administrator will process it. You can
                      cancel while it is pending.
                    </Alert>
                    <Button variant="secondary" onClick={() => void cancelDeletion()} disabled={saving}>
                      Cancel request
                    </Button>
                  </div>
                ) : (
                  <div className="mt-3 space-y-3">
                    <p className="text-sm text-muted">
                      Request deletion of your account and personal data. Published materials stay in the library without
                      your name. An administrator completes the request.
                    </p>
                    <Field label="Reason (optional)" htmlFor="delete-reason">
                      <Input id="delete-reason" value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} maxLength={500} />
                    </Field>
                    <Button variant="danger" onClick={() => void requestDeletion()} disabled={saving}>
                      Request account deletion
                    </Button>
                  </div>
                )}
              </Card>
            </div>
          )}
        </ScrollReveal>
      </div>
    </div>
  );
}
