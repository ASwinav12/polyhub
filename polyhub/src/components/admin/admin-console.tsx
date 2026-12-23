"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCheck2,
  Flag,
  FolderSync,
  HardDrive,
  History,
  LayoutDashboard,
  MessageSquare,
  Search,
  Trash2,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import { AdminIngestionPanel } from "@/components/admin/ingestion-panel";
import { SubmissionReview } from "@/components/admin/submission-review";
import { RESOURCE_KIND_LABEL, RESOURCE_PATH, useAdminAction } from "@/components/admin/admin-helpers";
import {
  AdminCommunityPanel,
  AdminLogsPanel,
  AdminNotificationsPanel,
  AdminReportsPanel,
  AdminSubjectsPanel,
  AdminUsersPanel,
  AdminVideosPanel,
} from "@/components/admin/admin-panels";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { ADMIN_TAB_IDS, type AdminTab } from "@/lib/admin-tabs";
import { MATERIAL_TYPE_LABELS, SUBMISSION_STATUS_LABELS } from "@/lib/constants";
import type { AdminOverview } from "@/lib/queries";
import type { AppRole, Catalog, ImportantQuestion, Material, Paper, Submission } from "@/lib/types";
import { cn, formatBytes, formatDate, formatDateTime } from "@/lib/utils";

const TAB_META: Record<AdminTab, { label: string; icon: LucideIcon }> = {
  overview: { label: "Overview", icon: LayoutDashboard },
  verification: { label: "Verification", icon: FileCheck2 },
  content: { label: "Content", icon: BookOpen },
  videos: { label: "Videos", icon: Video },
  notifications: { label: "Notifications", icon: Bell },
  ingestion: { label: "Ingestion", icon: FolderSync },
  reports: { label: "Reports", icon: Flag },
  community: { label: "Community", icon: MessageSquare },
  users: { label: "Users", icon: Users },
  subjects: { label: "Subjects", icon: Activity },
  logs: { label: "Activity log", icon: History },
};

const TABS = ADMIN_TAB_IDS.map((id) => ({ id, ...TAB_META[id] }));

export type { AdminTab } from "@/lib/admin-tabs";

export function AdminConsole({
  overview,
  catalog,
  role,
  currentUserId,
  initialTab = "overview",
}: {
  overview: AdminOverview;
  catalog: Catalog;
  role: AppRole;
  currentUserId: string;
  initialTab?: AdminTab;
}) {
  const router = useRouter();
  const run = useAdminAction();
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [reviewing, setReviewing] = useState<Submission | null>(null);
  const [submissionFilter, setSubmissionFilter] = useState("queue");
  const [submissionQuery, setSubmissionQuery] = useState("");
  const [contentKind, setContentKind] = useState<"material" | "paper" | "important_question">("material");
  const [contentQuery, setContentQuery] = useState("");

  const refresh = () => router.refresh();

  const stats = overview.stats;
  const queue = useMemo(
    () => overview.submissions.filter((submission) => submission.status === "pending" || submission.status === "reported"),
    [overview.submissions],
  );

  const submissions = useMemo(() => {
    const q = submissionQuery.trim().toLowerCase();
    return overview.submissions.filter((submission) => {
      if (submissionFilter === "queue" && submission.status !== "pending" && submission.status !== "reported") return false;
      if (submissionFilter === "needs_correction" && submission.status !== "needs_correction") return false;
      if (submissionFilter === "approved" && submission.status !== "approved") return false;
      if (submissionFilter === "rejected" && submission.status !== "rejected") return false;
      if (!q) return true;
      return (
        submission.title.toLowerCase().includes(q) ||
        (submission.subject?.code ?? "").toLowerCase().includes(q) ||
        (submission.author?.username ?? "").toLowerCase().includes(q)
      );
    });
  }, [overview.submissions, submissionFilter, submissionQuery]);

  const content = useMemo(() => {
    const source =
      contentKind === "material"
        ? overview.materials
        : contentKind === "paper"
          ? overview.papers
          : overview.importantQuestions;
    const q = contentQuery.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (item) => item.title.toLowerCase().includes(q) || (item.subject_code ?? "").toLowerCase().includes(q),
    );
  }, [contentKind, contentQuery, overview.materials, overview.papers, overview.importantQuestions]);

  const topPaths = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of overview.pageViews) {
      totals.set(row.path, (totals.get(row.path) ?? 0) + row.views);
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [overview.pageViews]);

  const statCards = stats
    ? [
        { label: "Pending submissions", value: stats.submissions_pending, tone: "warning" },
        { label: "Open reports", value: stats.reports_open, tone: "warning" },
        { label: "Pending videos", value: stats.videos_pending, tone: "warning" },
        { label: "Pending notifications", value: stats.notifications_pending, tone: "warning" },
        { label: "Published materials", value: stats.materials, tone: "neutral" },
        { label: "Published papers", value: stats.papers, tone: "neutral" },
        { label: "Important questions", value: stats.important_questions, tone: "neutral" },
        { label: "Downloads", value: stats.downloads, tone: "neutral" },
        { label: "Students", value: stats.users, tone: "neutral" },
        { label: "Page views (7 days)", value: stats.page_views_7d, tone: "neutral" },
      ]
    : [];

  return (
    <div className="container-page py-8 sm:py-10">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Administration</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">Admin dashboard</h1>
          <p className="mt-2 text-sm text-muted">
            Every action here is enforced by database policies and recorded in the moderation log.
          </p>
        </div>
        <Badge variant="brand">{role === "super_admin" ? "Super admin" : "Moderator"}</Badge>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[210px_1fr]">
        <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Admin sections">
          {TABS.map((item) => {
            const Icon = item.icon;
            const count =
              item.id === "verification"
                ? queue.length
                : item.id === "reports"
                  ? overview.reports.filter((report) => report.status === "open" || report.status === "in_review").length
                  : item.id === "videos"
                    ? overview.videos.filter((video) => video.status === "pending").length
                    : item.id === "notifications"
                      ? overview.notifications.filter((notification) => notification.status === "pending").length
                      : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={tab === item.id ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                  tab === item.id ? "bg-surface-2 text-ink" : "text-muted hover:bg-surface-2/60 hover:text-ink",
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
                {count > 0 && <Badge variant="warning">{count}</Badge>}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0">
          {tab === "overview" && (
            <div className="space-y-6">
              {!stats ? (
                <EmptyState title="Statistics are unavailable" description="Your account may not have administrator access." />
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
                    {statCards.map((stat) => (
                      <Card key={stat.label} className="p-4">
                        <p className="text-xs text-muted">{stat.label}</p>
                        <p className={cn("mt-1 font-display text-2xl font-bold", stat.tone === "warning" && stat.value > 0 ? "text-warning" : "text-ink")}>
                          {stat.value.toLocaleString()}
                        </p>
                      </Card>
                    ))}
                  </div>

                  <div className="grid gap-6 lg:grid-cols-2">
                    <Card className="p-5">
                      <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                        <HardDrive className="h-4 w-4 text-brand" /> Storage usage
                      </h2>
                      {overview.storage.length === 0 ? (
                        <p className="mt-3 text-sm text-muted">No files stored yet.</p>
                      ) : (
                        <table className="mt-3 w-full text-sm">
                          <thead>
                            <tr className="text-left text-xs text-muted">
                              <th className="pb-2 font-medium">Bucket</th>
                              <th className="pb-2 font-medium">Files</th>
                              <th className="pb-2 font-medium">Size</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {overview.storage.map((row) => (
                              <tr key={row.bucket}>
                                <td className="py-2 font-medium text-ink">{row.bucket}</td>
                                <td className="py-2 text-muted">{row.objects}</td>
                                <td className="py-2 text-muted">{formatBytes(row.bytes)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      <p className="mt-3 text-xs text-muted">
                        Free-tier limit: 1 GB of storage. Uploads are limited to 10 MB per file.
                      </p>
                    </Card>

                    <Card className="p-5">
                      <h2 className="text-base font-semibold text-ink">Most visited pages</h2>
                      <p className="mt-1 text-xs text-muted">Aggregated counts only. No personal data is collected.</p>
                      {topPaths.length === 0 ? (
                        <p className="mt-3 text-sm text-muted">No page views recorded yet.</p>
                      ) : (
                        <ul className="mt-3 space-y-2">
                          {topPaths.map(([path, views]) => (
                            <li key={path} className="flex items-center justify-between text-sm">
                              <span className="truncate font-mono text-xs text-muted">{path}</span>
                              <span className="font-medium text-ink">{views.toLocaleString()}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  </div>

                  <Card className="p-5">
                    <h2 className="text-base font-semibold text-ink">Recent moderation activity</h2>
                    <ul className="mt-3 divide-y divide-line">
                      {overview.logs.slice(0, 8).map((log) => (
                        <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                          <span>
                            <span className="font-medium text-ink">{log.action.replace(/_/g, " ")}</span>
                            <span className="text-muted">
                              {" "}
                              on {RESOURCE_KIND_LABEL[log.target_type] ?? log.target_type} by {log.actor?.display_name ?? "System"}
                            </span>
                          </span>
                          <span className="text-xs text-muted">{formatDateTime(log.created_at)}</span>
                        </li>
                      ))}
                      {overview.logs.length === 0 && <li className="py-3 text-sm text-muted">No activity yet.</li>}
                    </ul>
                  </Card>
                </>
              )}
            </div>
          )}

          {tab === "verification" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
                  <Input
                    value={submissionQuery}
                    onChange={(event) => setSubmissionQuery(event.target.value)}
                    placeholder="Search by title, subject code or username"
                    className="pl-9"
                    aria-label="Search submissions"
                  />
                </div>
                <Select
                  value={submissionFilter}
                  onChange={(event) => setSubmissionFilter(event.target.value)}
                  className="sm:w-56"
                  aria-label="Filter submissions"
                >
                  <option value="queue">Verification queue ({queue.length})</option>
                  <option value="needs_correction">Correction requested</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="all">All submissions</option>
                </Select>
              </div>

              {submissions.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 className="h-6 w-6" />}
                  title="Nothing in this view"
                  description="New student uploads appear here for verification."
                />
              ) : (
                submissions.map((submission) => (
                  <Card key={submission.id} className="p-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          submission.status === "approved"
                            ? "success"
                            : submission.status === "rejected"
                              ? "danger"
                              : submission.status === "reported"
                                ? "neutral"
                                : "warning"
                        }
                      >
                        {SUBMISSION_STATUS_LABELS[submission.status] ?? submission.status}
                      </Badge>
                      <Badge variant="mono">{MATERIAL_TYPE_LABELS[submission.material_type] ?? submission.material_type}</Badge>
                      {submission.semester && <Badge variant="mono">SEM {submission.semester.number}</Badge>}
                      {submission.subject && <Badge variant="mono">{submission.subject.code}</Badge>}
                      {submission.analysis && (submission.analysis as { suggestion?: { uncertain?: boolean } }).suggestion?.uncertain && (
                        <Badge variant="warning">Uncertain classification</Badge>
                      )}
                    </div>
                    <h2 className="mt-3 text-base font-semibold text-ink">{submission.title}</h2>
                    <p className="mt-1 line-clamp-2 text-sm text-muted">{submission.description || "No description."}</p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-muted">
                        {submission.author?.display_name ?? "Student"} · {formatDate(submission.created_at)}
                        {submission.file_name ? ` · ${submission.file_name}` : " · text only"}
                      </p>
                      <Button size="sm" onClick={() => setReviewing(submission)}>
                        <Eye className="h-4 w-4" />
                        Review
                      </Button>
                    </div>
                  </Card>
                ))
              )}
            </div>
          )}

          {tab === "content" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
                  <Input
                    value={contentQuery}
                    onChange={(event) => setContentQuery(event.target.value)}
                    placeholder="Search published content"
                    className="pl-9"
                    aria-label="Search content"
                  />
                </div>
                <Select
                  value={contentKind}
                  onChange={(event) => setContentKind(event.target.value as typeof contentKind)}
                  className="sm:w-56"
                  aria-label="Content type"
                >
                  <option value="material">Study materials ({overview.materials.length})</option>
                  <option value="paper">Question papers ({overview.papers.length})</option>
                  <option value="important_question">Important questions ({overview.importantQuestions.length})</option>
                </Select>
              </div>

              {content.length === 0 ? (
                <EmptyState title="No content here yet" description="Approved submissions are published to this list." />
              ) : (
                content.map((item: Material | Paper | ImportantQuestion) => (
                  <Card key={item.id} className="p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={item.is_published ? "success" : "neutral"}>{item.is_published ? "Published" : "Hidden"}</Badge>
                      {item.subject && <Badge variant="mono">{item.subject.code}</Badge>}
                      {item.semester && <Badge variant="mono">SEM {item.semester.number}</Badge>}
                      <span className="text-xs text-muted">{item.download_count} downloads</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          href={`${RESOURCE_PATH[contentKind]}/${item.id}`}
                          className="block truncate text-sm font-medium text-ink hover:text-brand"
                        >
                          {item.title}
                        </Link>
                        <p className="mt-0.5 text-xs text-muted">
                          {item.contributor_name ?? "Anonymous"} · {formatDate(item.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void run(
                              item.is_published ? "Content hidden" : "Content restored",
                              (supabase) =>
                                supabase.rpc("admin_set_resource_published", {
                                  p_kind: contentKind,
                                  p_id: item.id,
                                  p_published: !item.is_published,
                                }),
                              refresh,
                            )
                          }
                        >
                          {item.is_published ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          {item.is_published ? "Hide" : "Restore"}
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            if (!window.confirm("Delete this resource permanently?")) return;
                            void run(
                              "Content deleted",
                              (supabase) =>
                                supabase.rpc("admin_moderate_content", {
                                  p_target_type: contentKind,
                                  p_target_id: item.id,
                                  p_action: "delete",
                                  p_reason: "Deleted by administrator",
                                }),
                              refresh,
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
          )}

          {tab === "videos" && <AdminVideosPanel videos={overview.videos} onDone={refresh} />}
          {tab === "notifications" && (
            <AdminNotificationsPanel
              notifications={overview.notifications}
              syncRuns={overview.syncRuns}
              syncExclusions={overview.syncExclusions}
              syncSettings={overview.notificationSyncSettings}
              role={role}
              onDone={refresh}
            />
          )}
          {tab === "ingestion" && <AdminIngestionPanel role={role} onDone={refresh} currentUserId={currentUserId} />}
          {tab === "reports" && <AdminReportsPanel overview={overview} onDone={refresh} />}
          {tab === "community" && <AdminCommunityPanel overview={overview} onDone={refresh} />}
          {tab === "users" && (
            <AdminUsersPanel
              users={overview.users}
              deletionRequests={overview.deletionRequests}
              role={role}
              currentUserId={currentUserId}
              onDone={refresh}
            />
          )}
          {tab === "subjects" && <AdminSubjectsPanel catalog={catalog} role={role} onDone={refresh} />}
          {tab === "logs" && <AdminLogsPanel logs={overview.logs} />}
        </div>
      </div>

      <Modal
        open={Boolean(reviewing)}
        onClose={() => setReviewing(null)}
        title="Verification centre"
        description="Review the original document, the extracted text and the suggested classification."
        size="full"
      >
        {reviewing && (
          <SubmissionReview
            submission={reviewing}
            catalog={catalog}
            logs={overview.logs}
            onClose={() => setReviewing(null)}
            onDone={() => {
              setReviewing(null);
              refresh();
            }}
          />
        )}
      </Modal>

      <div className="mt-10 flex flex-wrap gap-3 text-sm">
        <Link href="/" className={buttonClasses({ variant: "ghost", size: "sm" })}>
          Back to the site
        </Link>
      </div>
    </div>
  );
}
