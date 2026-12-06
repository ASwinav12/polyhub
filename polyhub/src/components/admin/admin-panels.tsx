"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Eye, EyeOff, Lock, Plus, Rss, RotateCcw, Search, Trash2, Unlock, XCircle } from "lucide-react";
import { RESOURCE_KIND_LABEL, useAdminAction } from "@/components/admin/admin-helpers";
import { NotificationSyncCard } from "@/components/admin/notification-sync-card";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/database.types";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS, REPORT_REASON_LABELS, ROLE_LABELS } from "@/lib/constants";
import type { AdminOverview } from "@/lib/queries";
import type { AppRole, Catalog, ModerationLog, Profile, Report, UniversityNotification, Video } from "@/lib/types";
import { DEFAULT_REVISION, REVISION_SCHEMES, REVISION_SCHEME_META, type RevisionScheme } from "@/lib/revisions";
import type { NotificationSyncExclusion, NotificationSyncRun, NotificationSyncSettings } from "@/lib/sbte/shared";
import { formatDate, formatDateTime, friendlyError, timeAgo } from "@/lib/utils";
import { notificationSchema } from "@/lib/validations";

// ------------------------------------------------------------------ videos ----
export function AdminVideosPanel({ videos, onDone }: { videos: Video[]; onDone: () => void }) {
  const run = useAdminAction();
  const [status, setStatus] = useState("pending");
  const filtered = videos.filter((video) => (status === "all" ? true : video.status === status));

  return (
    <div className="space-y-4">
      <Select value={status} onChange={(event) => setStatus(event.target.value)} className="sm:w-56" aria-label="Video status">
        <option value="pending">Pending review</option>
        <option value="approved">Approved</option>
        <option value="rejected">Rejected</option>
        <option value="all">All videos</option>
      </Select>

      {filtered.length === 0 ? (
        <EmptyState title="No videos in this view" description="Student submissions appear here for approval." />
      ) : (
        filtered.map((video) => (
          <Card key={video.id} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={video.status === "approved" ? "success" : video.status === "rejected" ? "danger" : "warning"}>
                {video.status}
              </Badge>
              {video.subject && <Badge variant="mono">{video.subject.code}</Badge>}
              {video.semester && <Badge variant="mono">SEM {video.semester.number}</Badge>}
            </div>
            <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <a
                  href={`https://www.youtube.com/watch?v=${video.youtube_video_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block truncate text-sm font-medium text-ink hover:text-brand"
                >
                  {video.title}
                </a>
                <p className="mt-0.5 line-clamp-2 text-sm text-muted">{video.description || "No description."}</p>
                <p className="mt-1 text-xs text-muted">
                  {video.author?.display_name ?? "Student"} · {formatDate(video.created_at)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {video.status !== "approved" && (
                  <Button
                    size="sm"
                    onClick={() =>
                      void run("Video approved", (supabase) => supabase.rpc("admin_review_video", { p_video_id: video.id, p_action: "approve" }), onDone)
                    }
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Approve
                  </Button>
                )}
                {video.status !== "rejected" && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void run("Video rejected", (supabase) => supabase.rpc("admin_review_video", { p_video_id: video.id, p_action: "reject" }), onDone)
                    }
                  >
                    <XCircle className="h-4 w-4" />
                    Reject
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    if (!window.confirm("Delete this video submission?")) return;
                    void run(
                      "Video deleted",
                      (supabase) =>
                        supabase.rpc("admin_moderate_content", {
                          p_target_type: "video",
                          p_target_id: video.id,
                          p_action: "delete",
                          p_reason: "Deleted by administrator",
                        }),
                      onDone,
                    );
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
              </div>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

// ----------------------------------------------------------- notifications ----
export function AdminNotificationsPanel({
  notifications,
  syncRuns,
  syncExclusions,
  syncSettings,
  role,
  onDone,
}: {
  notifications: UniversityNotification[];
  syncRuns: NotificationSyncRun[];
  syncExclusions: NotificationSyncExclusion[];
  syncSettings: NotificationSyncSettings;
  role: AppRole;
  onDone: () => void;
}) {
  const run = useAdminAction();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<string>(NOTIFICATION_CATEGORIES[0].value);
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [publishedOn, setPublishedOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [originFilter, setOriginFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notifications.filter((notification) => {
      if (statusFilter !== "all" && notification.status !== statusFilter) return false;
      if (originFilter === "sbte" && !notification.external_id) return false;
      if (originFilter === "manual" && (notification.external_id || !notification.is_official)) return false;
      if (originFilter === "community" && notification.is_official) return false;
      if (categoryFilter !== "all" && notification.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        notification.title.toLowerCase().includes(q) ||
        (notification.reference_no ?? "").toLowerCase().includes(q) ||
        notification.source_name.toLowerCase().includes(q) ||
        (notification.body ?? "").toLowerCase().includes(q)
      );
    });
  }, [notifications, query, statusFilter, originFilter, categoryFilter]);

  async function publish(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = notificationSchema.safeParse({ title, body, category, sourceUrl, sourceName, publishedOn });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the form.");
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { error: insertError } = await supabase.from("university_notifications").insert({
      title: parsed.data.title,
      body: parsed.data.body || null,
      category: parsed.data.category as Database["public"]["Enums"]["notification_category"],
      source_url: parsed.data.sourceUrl,
      source_name: parsed.data.sourceName,
      published_on: parsed.data.publishedOn || new Date().toISOString().slice(0, 10),
      status: "approved",
    });
    setBusy(false);
    if (insertError) {
      setError(friendlyError(insertError));
      return;
    }
    toast({ title: "Official notification published", variant: "success" });
    setTitle("");
    setBody("");
    setSourceUrl("");
    setSourceName("");
    setPublishedOn("");
    setOpen(false);
    onDone();
  }

  return (
    <div className="space-y-5">
      <NotificationSyncCard
        runs={syncRuns}
        exclusions={syncExclusions}
        settings={syncSettings}
        role={role}
        onDone={onDone}
      />

      <Alert variant="info">
        SBTE Kerala circulars sync automatically from the official portal above. Publish manually only after checking
        the original source (for example SITTTR academic circulars not listed on SBTE). If a manual entry matches a
        circular later scraped from SBTE, the sync adopts it instead of creating a duplicate.
      </Alert>

      <div>
        <Button variant="secondary" onClick={() => setOpen((value) => !value)}>
          <Plus className="h-4 w-4" />
          {open ? "Close manual form" : "Publish an official notification manually"}
        </Button>
      </div>

      {open && (
        <Card className="p-5">
          <form onSubmit={(event) => void publish(event)} className="space-y-4" noValidate>
            {error && <Alert variant="error">{error}</Alert>}
            <Field label="Title" htmlFor="notif-title" required>
              <Input id="notif-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={240} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Category" htmlFor="notif-cat" required>
                <Select id="notif-cat" value={category} onChange={(event) => setCategory(event.target.value)}>
                  {NOTIFICATION_CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Date on the source" htmlFor="notif-date">
                <Input id="notif-date" type="date" value={publishedOn} onChange={(event) => setPublishedOn(event.target.value)} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Original source link" htmlFor="notif-url" required hint="https://…">
                <Input id="notif-url" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://sitttrkerala.ac.in/..." />
              </Field>
              <Field label="Source name" htmlFor="notif-source" required>
                <Input id="notif-source" value={sourceName} onChange={(event) => setSourceName(event.target.value)} placeholder="SITTTR Kerala" />
              </Field>
            </div>
            <Field label="Summary" htmlFor="notif-body" hint="Optional. Keep it factual and short.">
              <Textarea id="notif-body" value={body} onChange={(event) => setBody(event.target.value)} maxLength={20000} />
            </Field>
            <Button type="submit" disabled={busy}>
              {busy && <Spinner />}
              Publish as verified official
            </Button>
          </form>
        </Card>
      )}

      <div className="grid gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-[1fr_150px_180px_190px]">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search title, circular no. or source"
          aria-label="Search notifications"
        />
        <Select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Notification status">
          <option value="all">All statuses</option>
          <option value="pending">Pending review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </Select>
        <Select value={originFilter} onChange={(event) => setOriginFilter(event.target.value)} aria-label="Notification origin">
          <option value="all">All origins</option>
          <option value="sbte">SBTE live sync</option>
          <option value="manual">Admin published</option>
          <option value="community">Community submitted</option>
        </Select>
        <Select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Notification category">
          <option value="all">All categories</option>
          {NOTIFICATION_CATEGORIES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </Select>
      </div>

      <p className="text-xs text-muted">
        Showing {filtered.length} of {notifications.length} loaded notifications
      </p>

      {filtered.length === 0 ? (
        <EmptyState
          title="No notifications in this view"
          description="Adjust the filters, run an SBTE sync above, or publish a notification manually."
        />
      ) : (
        filtered.map((notification) => (
          <Card key={notification.id} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={notification.status === "approved" ? "success" : notification.status === "rejected" ? "danger" : "warning"}>
                {notification.status}
              </Badge>
              {notification.external_id ? (
                <Badge variant="brand">
                  <Rss className="h-3 w-3" /> SBTE live
                </Badge>
              ) : (
                notification.is_official && <Badge variant="brand">Official</Badge>
              )}
              <Badge variant="neutral">{NOTIFICATION_CATEGORY_LABELS[notification.category]}</Badge>
              {notification.reference_no && <Badge variant="mono">{notification.reference_no}</Badge>}
              {notification.upstream_type === "news" && <Badge variant="neutral">News</Badge>}
            </div>
            <h3 className="mt-2 text-sm font-semibold text-ink">{notification.title}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
              <span>{notification.source_name}</span>
              <span>·</span>
              <span>{formatDate(notification.published_on ?? notification.created_at)}</span>
              {notification.synced_at && (
                <>
                  <span>·</span>
                  <span title={formatDateTime(notification.synced_at)}>synced {timeAgo(notification.synced_at)}</span>
                </>
              )}
              {notification.source_url && (
                <>
                  <span>·</span>
                  <a
                    href={notification.source_url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                  >
                    official source <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              )}
            </p>
            {notification.admin_note && (
              <p className="mt-2 rounded-lg bg-surface-2 px-3 py-1.5 text-xs text-muted">
                Admin note: {notification.admin_note}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {notification.status === "pending" && (
                <>
                  <Button
                    size="sm"
                    onClick={() =>
                      void run("Notification verified and published", (supabase) => supabase.rpc("admin_review_notification", { p_notification_id: notification.id, p_action: "approve" }), onDone)
                    }
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Verify and publish
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void run("Notification rejected", (supabase) => supabase.rpc("admin_review_notification", { p_notification_id: notification.id, p_action: "reject" }), onDone)
                    }
                  >
                    <XCircle className="h-4 w-4" />
                    Reject
                  </Button>
                </>
              )}
              {notification.status === "approved" && (
                <>
                  <Link
                    href={`/notifications/${notification.id}`}
                    className={buttonClasses({ variant: "ghost", size: "sm" })}
                  >
                    <Eye className="h-4 w-4" />
                    View public page
                  </Link>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void run(
                        "Notification hidden",
                        (supabase) =>
                          supabase.rpc("admin_moderate_content", {
                            p_target_type: "notification",
                            p_target_id: notification.id,
                            p_action: "hide",
                            p_reason: "Hidden by administrator",
                          }),
                        onDone,
                      )
                    }
                  >
                    <EyeOff className="h-4 w-4" />
                    Hide
                  </Button>
                </>
              )}
              {notification.status === "rejected" && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void run(
                      "Notification restored",
                      (supabase) =>
                        supabase.rpc("admin_moderate_content", {
                          p_target_type: "notification",
                          p_target_id: notification.id,
                          p_action: "restore",
                        }),
                      onDone,
                    )
                  }
                >
                  <RotateCcw className="h-4 w-4" />
                  Restore
                </Button>
              )}
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  const message = notification.external_id
                    ? "Delete this notification? It will also be excluded so future SBTE syncs do not re-add it."
                    : "Delete this notification?";
                  if (!window.confirm(message)) return;
                  void run(
                    "Notification deleted",
                    (supabase) =>
                      supabase.rpc("admin_moderate_content", {
                        p_target_type: "notification",
                        p_target_id: notification.id,
                        p_action: "delete",
                      }),
                    onDone,
                  );
                }}
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

// ----------------------------------------------------------------- reports ----
export function AdminReportsPanel({ overview, onDone }: { overview: AdminOverview; onDone: () => void }) {
  const run = useAdminAction();
  const [status, setStatus] = useState("open");

  const snippet = useMemo(() => {
    const map = new Map<string, string>();
    for (const message of overview.chatMessages) map.set(message.id, message.content);
    for (const doubt of overview.doubts) map.set(doubt.id, `${doubt.title} — ${doubt.body}`);
    for (const answer of overview.answers) map.set(answer.id, answer.body);
    for (const video of overview.videos) map.set(video.id, video.title);
    for (const notification of overview.notifications) map.set(notification.id, notification.title);
    for (const material of overview.materials) map.set(material.id, material.title);
    for (const paper of overview.papers) map.set(paper.id, paper.title);
    for (const item of overview.importantQuestions) map.set(item.id, item.title);
    return map;
  }, [overview]);

  const reports: Report[] = overview.reports.filter((report) =>
    status === "all" ? true : status === "open" ? report.status === "open" || report.status === "in_review" : report.status === status,
  );

  return (
    <div className="space-y-4">
      <Select value={status} onChange={(event) => setStatus(event.target.value)} className="sm:w-56" aria-label="Report status">
        <option value="open">Open and in review</option>
        <option value="resolved">Resolved</option>
        <option value="dismissed">Dismissed</option>
        <option value="all">All reports</option>
      </Select>

      {reports.length === 0 ? (
        <EmptyState title="No reports in this view" description="Reported content appears here for moderation." />
      ) : (
        reports.map((report) => (
          <Card key={report.id} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={report.status === "open" ? "warning" : report.status === "in_review" ? "brand" : "neutral"}>{report.status}</Badge>
              <Badge variant="neutral">{RESOURCE_KIND_LABEL[report.target_type] ?? report.target_type}</Badge>
              <Badge variant="danger">{REPORT_REASON_LABELS[report.reason] ?? report.reason}</Badge>
            </div>
            {snippet.get(report.target_id) && (
              <p className="mt-2 line-clamp-3 rounded-lg bg-surface-2 p-3 text-sm text-ink/90">{snippet.get(report.target_id)}</p>
            )}
            {report.details && <p className="mt-2 text-sm text-muted">Reporter note: {report.details}</p>}
            <p className="mt-2 text-xs text-muted">
              Reported by {report.reporter?.display_name ?? "Student"} · {formatDateTime(report.created_at)}
            </p>
            {(report.status === "open" || report.status === "in_review") && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    void run(
                      "Report resolved and content hidden",
                      (supabase) =>
                        supabase.rpc("admin_resolve_report", {
                          p_report_id: report.id,
                          p_status: "resolved",
                          p_note: "Content hidden after review",
                          p_hide_content: true,
                        }),
                      onDone,
                    )
                  }
                >
                  <EyeOff className="h-4 w-4" />
                  Hide content and resolve
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void run(
                      "Report resolved",
                      (supabase) => supabase.rpc("admin_resolve_report", { p_report_id: report.id, p_status: "resolved", p_note: "Reviewed" }),
                      onDone,
                    )
                  }
                >
                  Resolve
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void run(
                      "Report dismissed",
                      (supabase) => supabase.rpc("admin_resolve_report", { p_report_id: report.id, p_status: "dismissed", p_note: "No action needed" }),
                      onDone,
                    )
                  }
                >
                  Dismiss
                </Button>
              </div>
            )}
          </Card>
        ))
      )}
    </div>
  );
}

// --------------------------------------------------------------- community ----
export function AdminCommunityPanel({ overview, onDone }: { overview: AdminOverview; onDone: () => void }) {
  const run = useAdminAction();
  const moderate = (type: string, id: string, action: string, label: string) =>
    void run(label, (supabase) => supabase.rpc("admin_moderate_content", { p_target_type: type, p_target_id: id, p_action: action, p_reason: "Moderated by administrator" }), onDone);

  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-base font-semibold text-ink">Recent chat messages</h2>
        <div className="mt-3 space-y-3">
          {overview.chatMessages.slice(0, 40).map((message) => (
            <Card key={message.id} className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                {message.is_hidden && <Badge variant="danger">Hidden</Badge>}
                <Badge variant="neutral">{message.group?.name ?? "Room"}</Badge>
                <span className="text-xs text-muted">
                  {message.author?.display_name ?? "Student"} · {formatDateTime(message.created_at)}
                </span>
              </div>
              <p className="mt-2 text-sm text-ink/90">{message.content}</p>
              <div className="mt-3 flex gap-2">
                {message.is_hidden ? (
                  <Button size="sm" variant="secondary" onClick={() => moderate("chat_message", message.id, "restore", "Message restored")}>
                    Restore
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => moderate("chat_message", message.id, "hide", "Message hidden")}>
                    <EyeOff className="h-4 w-4" />
                    Hide
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    if (!window.confirm("Delete this message?")) return;
                    moderate("chat_message", message.id, "delete", "Message deleted");
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
              </div>
            </Card>
          ))}
          {overview.chatMessages.length === 0 && <p className="text-sm text-muted">No messages yet.</p>}
        </div>
      </section>

      <section>
        <h2 className="text-base font-semibold text-ink">Recent doubt questions</h2>
        <div className="mt-3 space-y-3">
          {overview.doubts.slice(0, 40).map((doubt) => (
            <Card key={doubt.id} className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                {doubt.is_hidden && <Badge variant="danger">Hidden</Badge>}
                {doubt.is_locked && <Badge variant="neutral">Closed</Badge>}
                {doubt.is_resolved && <Badge variant="success">Solved</Badge>}
                <span className="text-xs text-muted">
                  {doubt.author?.display_name ?? "Student"} · {formatDateTime(doubt.created_at)}
                </span>
              </div>
              <p className="mt-2 text-sm font-medium text-ink">{doubt.title}</p>
              <p className="mt-1 line-clamp-2 text-sm text-muted">{doubt.body}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {doubt.is_hidden ? (
                  <Button size="sm" variant="secondary" onClick={() => moderate("doubt_question", doubt.id, "restore", "Question restored")}>
                    Restore
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => moderate("doubt_question", doubt.id, "hide", "Question hidden")}>
                    <EyeOff className="h-4 w-4" />
                    Hide
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => moderate("doubt_question", doubt.id, doubt.is_locked ? "unlock" : "lock", doubt.is_locked ? "Question reopened" : "Question closed")}
                >
                  {doubt.is_locked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                  {doubt.is_locked ? "Reopen" : "Close"}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    if (!window.confirm("Delete this question and its answers?")) return;
                    moderate("doubt_question", doubt.id, "delete", "Question deleted");
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
              </div>
            </Card>
          ))}
          {overview.doubts.length === 0 && <p className="text-sm text-muted">No questions yet.</p>}
        </div>
      </section>

      <section>
        <h2 className="text-base font-semibold text-ink">Recent answers</h2>
        <div className="mt-3 space-y-3">
          {overview.answers.slice(0, 40).map((answer) => (
            <Card key={answer.id} className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                {answer.is_hidden && <Badge variant="danger">Hidden</Badge>}
                {answer.is_accepted && <Badge variant="success">Best answer</Badge>}
                <span className="text-xs text-muted">
                  {answer.author?.display_name ?? "Student"} · {formatDateTime(answer.created_at)}
                </span>
              </div>
              <p className="mt-2 line-clamp-3 text-sm text-ink/90">{answer.body}</p>
              <div className="mt-3 flex gap-2">
                {answer.is_hidden ? (
                  <Button size="sm" variant="secondary" onClick={() => moderate("doubt_answer", answer.id, "restore", "Answer restored")}>
                    Restore
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => moderate("doubt_answer", answer.id, "hide", "Answer hidden")}>
                    <EyeOff className="h-4 w-4" />
                    Hide
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    if (!window.confirm("Delete this answer?")) return;
                    moderate("doubt_answer", answer.id, "delete", "Answer deleted");
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
              </div>
            </Card>
          ))}
          {overview.answers.length === 0 && <p className="text-sm text-muted">No answers yet.</p>}
        </div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------- users ----
export function AdminUsersPanel({
  users,
  deletionRequests,
  role,
  currentUserId,
  onDone,
}: {
  users: Profile[];
  deletionRequests: AdminOverview["deletionRequests"];
  role: AppRole;
  currentUserId: string;
  onDone: () => void;
}) {
  const run = useAdminAction();
  const [query, setQuery] = useState("");
  const filtered = users.filter((user) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return user.username.toLowerCase().includes(q) || user.display_name.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search students" className="pl-9" aria-label="Search students" />
      </div>

      <div className="space-y-3">
        {filtered.slice(0, 100).map((user) => (
          <Card key={user.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={user.display_name} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">
                  {user.display_name} {user.id === currentUserId && <span className="text-xs text-muted">(you)</span>}
                </p>
                <p className="truncate font-mono text-xs text-muted">
                  @{user.username} · joined {formatDate(user.created_at)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {user.is_suspended && <Badge variant="danger">Suspended</Badge>}
              {role === "super_admin" ? (
                <Select
                  defaultValue="student"
                  onChange={(event) => {
                    const nextRole = event.target.value as AppRole;
                    if (!window.confirm(`Change this user's role to ${ROLE_LABELS[nextRole]}?`)) {
                      event.target.value = "student";
                      return;
                    }
                    void run("Role updated", (supabase) => supabase.rpc("admin_set_user_role", { p_user_id: user.id, p_role: nextRole }), onDone);
                  }}
                  className="h-9 w-40 text-sm"
                  aria-label={`Role for ${user.display_name}`}
                >
                  <option value="student">Student</option>
                  <option value="moderator">Moderator</option>
                  <option value="super_admin">Super admin</option>
                </Select>
              ) : (
                <Badge variant="neutral">Role managed by super admins</Badge>
              )}
              {user.id !== currentUserId && (
                <Button
                  variant={user.is_suspended ? "secondary" : "danger"}
                  size="sm"
                  onClick={() => {
                    if (!user.is_suspended && !window.confirm("Suspend this account? They will not be able to upload or post.")) return;
                    void run(
                      user.is_suspended ? "Account restored" : "Account suspended",
                      (supabase) =>
                        supabase.rpc("admin_set_user_suspended", {
                          p_user_id: user.id,
                          p_suspended: !user.is_suspended,
                          p_reason: user.is_suspended ? "Restored by administrator" : "Suspended by administrator",
                        }),
                      onDone,
                    );
                  }}
                >
                  {user.is_suspended ? "Restore" : "Suspend"}
                </Button>
              )}
            </div>
          </Card>
        ))}
        {filtered.length === 0 && <p className="text-sm text-muted">No users match your search.</p>}
      </div>

      <section>
        <h2 className="text-base font-semibold text-ink">Account deletion requests</h2>
        {deletionRequests.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No deletion requests.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {deletionRequests.map((request) => (
              <Card key={request.id} className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={request.status === "pending" ? "warning" : "neutral"}>{request.status}</Badge>
                  <span className="text-xs text-muted">{formatDateTime(request.requested_at)}</span>
                </div>
                <p className="mt-2 text-sm text-ink">{request.user_label ?? "Account"}</p>
                {request.reason && <p className="mt-1 text-sm text-muted">Reason: {request.reason}</p>}
                {request.status === "pending" && (
                  <p className="mt-2 text-xs text-muted">
                    Deleting the sign-in account requires a privileged server function that is not part of this
                    deployment. Until that is configured, handle this request manually before marking it complete.
                  </p>
                )}
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- subjects ----
export function AdminSubjectsPanel({ catalog, role, onDone }: { catalog: Catalog; role: AppRole; onDone: () => void }) {
  const run = useAdminAction();
  const { toast } = useToast();
  const [courseId, setCourseId] = useState(catalog.courses[0]?.id ?? "");
  const [branchId, setBranchId] = useState("");
  const [semesterId, setSemesterId] = useState("");
  const [subjectRevision, setSubjectRevision] = useState<RevisionScheme>(DEFAULT_REVISION);
  const [revisionFilter, setRevisionFilter] = useState<RevisionScheme | "">(DEFAULT_REVISION);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [semesterNumber, setSemesterNumber] = useState("");
  const [semesterName, setSemesterName] = useState("");

  const branches = catalog.branches.filter((branch) => branch.course_id === courseId);
  const semesters = catalog.semesters.filter((semester) => semester.course_id === courseId);
  const subjects = catalog.subjects.filter(
    (subject) =>
      subject.course_id === courseId &&
      (!revisionFilter || subject.revision === revisionFilter) &&
      (!branchId || subject.branch_id === branchId || (subject.branch_id === null && (!subject.applicable_branch_ids || subject.applicable_branch_ids.includes(branchId)))) &&
      (!semesterId || subject.semester_id === semesterId),
  );

  async function addSubject(event: React.FormEvent) {
    event.preventDefault();
    if (!/^[0-9]{3,5}[A-Z]?$/i.test(code.trim()) || name.trim().length < 3 || !semesterId) {
      toast({ title: "Enter a numeric subject code, a name and a semester", variant: "error" });
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.from("subjects").insert({
      code: code.trim(),
      name: name.trim(),
      course_id: courseId,
      revision: subjectRevision,
      branch_id: branchId || null,
      semester_id: semesterId,
    });
    setBusy(false);
    if (error) {
      toast({ title: "Could not add the subject", description: friendlyError(error), variant: "error" });
      return;
    }
    toast({ title: "Subject added", variant: "success" });
    setCode("");
    setName("");
    onDone();
  }

  async function addSemester(event: React.FormEvent) {
    event.preventDefault();
    const number = Number(semesterNumber);
    if (!Number.isInteger(number) || number < 1 || number > 12 || !semesterName.trim()) {
      toast({ title: "Enter a semester number (1-12) and a name", variant: "error" });
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.from("semesters").insert({ course_id: courseId, number, name: semesterName.trim() });
    setBusy(false);
    if (error) {
      toast({ title: "Could not add the semester", description: friendlyError(error), variant: "error" });
      return;
    }
    toast({ title: "Semester added", variant: "success" });
    setSemesterNumber("");
    setSemesterName("");
    onDone();
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Course" htmlFor="adm-course">
          <Select id="adm-course" value={courseId} onChange={(event) => { setCourseId(event.target.value); setBranchId(""); setSemesterId(""); }}>
            {catalog.courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Branch" htmlFor="adm-branch">
          <Select id="adm-branch" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            <option value="">All / common</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Semester" htmlFor="adm-semester">
          <Select id="adm-semester" value={semesterId} onChange={(event) => setSemesterId(event.target.value)}>
            <option value="">All semesters</option>
            {semesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                Semester {semester.number}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Card className="p-5">
        <h2 className="text-base font-semibold text-ink">Add a subject</h2>
        <form onSubmit={(event) => void addSubject(event)} className="mt-4 grid gap-4 sm:grid-cols-4">
          <Field label="Revision" htmlFor="new-subject-revision" required>
            <Select
              id="new-subject-revision"
              value={subjectRevision}
              onChange={(event) => setSubjectRevision(event.target.value as RevisionScheme)}
            >
              {REVISION_SCHEMES.map((rev) => (
                <option key={rev} value={rev}>
                  {REVISION_SCHEME_META[rev].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Code" htmlFor="new-subject-code" required>
            <Input id="new-subject-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="3132" />
          </Field>
          <Field label="Name" htmlFor="new-subject-name" required className="sm:col-span-2">
            <Input id="new-subject-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Programming in C" />
          </Field>
          <div className="sm:col-span-4">
            <Button type="submit" disabled={busy || !semesterId}>
              {busy && <Spinner />}
              Add subject to the selected semester
            </Button>
            {!semesterId && <p className="mt-2 text-xs text-muted">Select a semester first.</p>}
          </div>
        </form>
      </Card>

      {role === "super_admin" && (
        <Card className="p-5">
          <h2 className="text-base font-semibold text-ink">Add a semester</h2>
          <form onSubmit={(event) => void addSemester(event)} className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Number" htmlFor="new-semester-number" required>
              <Input id="new-semester-number" value={semesterNumber} onChange={(event) => setSemesterNumber(event.target.value)} inputMode="numeric" placeholder="7" />
            </Field>
            <Field label="Name" htmlFor="new-semester-name" required>
              <Input id="new-semester-name" value={semesterName} onChange={(event) => setSemesterName(event.target.value)} placeholder="Semester 7" />
            </Field>
            <div className="flex items-end">
              <Button type="submit" variant="secondary" disabled={busy}>
                Add semester
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-ink">
            Subjects ({subjects.length}
            {subjects.length > 200 ? ", first 200 shown" : ""})
          </h2>
          <Select
            aria-label="Filter subjects by revision"
            value={revisionFilter}
            onChange={(event) => setRevisionFilter(event.target.value as RevisionScheme | "")}
            className="max-w-[220px]"
          >
            <option value="">All revisions</option>
            {REVISION_SCHEMES.map((rev) => (
              <option key={rev} value={rev}>
                {REVISION_SCHEME_META[rev].label}
              </option>
            ))}
          </Select>
        </div>
        <div className="mt-3 overflow-hidden rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Rev</th>
                <th className="px-3 py-2 font-medium">Code</th>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Branch</th>
                <th className="px-3 py-2 font-medium">Semester</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {subjects.slice(0, 200).map((subject) => (
                <tr key={subject.id}>
                  <td className="px-3 py-2 text-muted">{subject.revision}</td>
                  <td className="px-3 py-2 font-mono text-xs text-ink">{subject.code}</td>
                  <td className="px-3 py-2 text-ink">{subject.name}</td>
                  <td className="px-3 py-2 text-muted">
                    {catalog.branches.find((branch) => branch.id === subject.branch_id)?.code ??
                      (subject.applicable_branch_ids?.length
                        ? `Shared (${subject.applicable_branch_ids.map((id) => catalog.branches.find((b) => b.id === id)?.code ?? "").filter(Boolean).join(", ")})`
                        : "Common")}
                  </td>
                  <td className="px-3 py-2 text-muted">
                    {catalog.semesters.find((semester) => semester.id === subject.semester_id)?.number ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {subjects.length > 200 && <p className="mt-2 text-xs text-muted">Showing the first 200 subjects. Use the filters above to narrow the list.</p>}
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- logs ----
export function AdminLogsPanel({ logs }: { logs: ModerationLog[] }) {
  return (
    <Card className="overflow-hidden">
      {logs.length === 0 ? (
        <p className="p-6 text-sm text-muted">No moderation activity yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {logs.map((log) => (
            <li key={log.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm">
                  <span className="font-medium text-ink">{log.action.replace(/_/g, " ")}</span>
                  <span className="text-muted"> on {RESOURCE_KIND_LABEL[log.target_type] ?? log.target_type}</span>
                </p>
                <span className="text-xs text-muted">{formatDateTime(log.created_at)}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {log.actor?.display_name ?? "System"} (@{log.actor?.username ?? "system"})
              </p>
              {log.details && Object.keys(log.details).length > 0 && (
                <pre className="mt-2 max-h-24 overflow-auto rounded-lg bg-surface-2 p-2 font-mono text-[11px] text-muted">
                  {JSON.stringify(log.details, null, 2)}
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
