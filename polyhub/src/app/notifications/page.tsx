import type { Metadata } from "next";
import Link from "next/link";
import { Bell, ExternalLink, Rss } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { InteractiveCard, StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { NotificationBadges } from "@/components/notifications/notification-badges";
import { EmptyState } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Button, buttonClasses } from "@/components/ui/button";
import { NOTIFICATION_CATEGORIES, PAGE_SIZE } from "@/lib/constants";
import { getLiveNotificationSyncSummary, listNotifications } from "@/lib/queries";
import { SBTE_LISTING_PAGE_URL } from "@/lib/sbte/shared";
import { buildQuery, first } from "@/lib/search-params";
import { cn, formatDate, formatDateTime, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "University Notifications" };
export const dynamic = "force-dynamic";

const STALE_AFTER_MS = 26 * 60 * 60 * 1000;

function describeSyncFreshness(lastSyncedAt: string | null) {
  if (!lastSyncedAt) return { fresh: false, relative: "", exact: "" };
  const parsed = new Date(lastSyncedAt).getTime();
  if (Number.isNaN(parsed)) return { fresh: false, relative: "", exact: "" };
  return {
    fresh: Date.now() - parsed < STALE_AFTER_MS,
    relative: timeAgo(lastSyncedAt),
    exact: formatDateTime(lastSyncedAt),
  };
}

function LiveSyncStatus({ lastSyncedAt }: { lastSyncedAt: string | null }) {
  const { fresh, relative, exact } = describeSyncFreshness(lastSyncedAt);

  return (
    <div className="mb-6 flex flex-col gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "mt-1 h-2 w-2 shrink-0 rounded-full",
            lastSyncedAt && fresh ? "bg-success" : lastSyncedAt ? "bg-warning" : "bg-muted/50",
          )}
          aria-hidden="true"
        />
        <p className="text-muted">
          <Rss className="mr-1 inline h-3.5 w-3.5 text-brand" aria-hidden="true" />
          {lastSyncedAt ? (
            <>
              <span className="font-medium text-ink">SBTE Kerala live mirror</span> · Last synced{" "}
              <time dateTime={lastSyncedAt} title={exact}>
                {relative}
              </time>
              {!fresh && " · Sync may be delayed — check the official portal for same-day notices."}
            </>
          ) : (
            <>
              <span className="font-medium text-ink">Official SBTE Kerala circulars</span> · Mirrored periodically from
              the Information Corner once live sync is enabled.
            </>
          )}
        </p>
      </div>
      <a
        href={SBTE_LISTING_PAGE_URL}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="inline-flex shrink-0 items-center gap-1 font-medium text-brand hover:underline"
      >
        SBTE Information Corner <ExternalLink className="h-3 w-3" />
      </a>
    </div>
  );
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = first(sp.q);
  const category = first(sp.category);
  const rawSource = first(sp.source);
  const source = rawSource === "sbte" || rawSource === "manual" ? rawSource : "";
  const page = Math.max(1, Number(first(sp.page)) || 1);
  const [{ items, total }, syncSummary] = await Promise.all([
    listNotifications({ q, category, source: source || undefined, page }),
    getLiveNotificationSyncSummary(),
  ]);

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Updates"
            title="University Notifications"
            description="Live SBTE Kerala exam notifications, timetables, results, registration deadlines and circulars — always linked to the official document."
          />
          <form className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_220px_210px_auto]" role="search">
            <Field label="Search" htmlFor="notif-q">
              <Input
                id="notif-q"
                name="q"
                defaultValue={q ?? ""}
                placeholder="Search titles, keywords or circular no."
              />
            </Field>
            <Field label="Category" htmlFor="notif-category">
              <Select id="notif-category" name="category" defaultValue={category ?? ""}>
                <option value="">All categories</option>
                {NOTIFICATION_CATEGORIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Source" htmlFor="notif-source">
              <Select id="notif-source" name="source" defaultValue={source}>
                <option value="">All sources</option>
                <option value="sbte">SBTE Kerala (live)</option>
                <option value="manual">Admin &amp; community</option>
              </Select>
            </Field>
            <div className="flex items-end gap-2">
              <Button type="submit">Filter</Button>
              {(q || category || source) && (
                <Link href="/notifications" className={buttonClasses({ variant: "ghost" })}>
                  Clear
                </Link>
              )}
            </div>
          </form>
        </div>
      </div>

      <div className="container-page py-8 sm:py-10">
        <LiveSyncStatus lastSyncedAt={syncSummary.lastSyncedAt} />
        <p className="mb-4 text-sm text-muted">
          {total === 1 ? "1 notification" : `${total.toLocaleString()} notifications`}
        </p>
        {items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-6 w-6" />}
            title="No notifications found"
            description={
              q || category || source
                ? "Try clearing a filter or search for a circular number such as CTETVM."
                : "Notifications appear here once synced from SBTE Kerala or published by administrators."
            }
            action={
              q || category || source ? (
                <Link href="/notifications" className={buttonClasses({ variant: "secondary" })}>
                  Clear filters
                </Link>
              ) : (
                <a
                  href={SBTE_LISTING_PAGE_URL}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className={buttonClasses({ variant: "secondary" })}
                >
                  Open SBTE Kerala portal <ExternalLink className="h-4 w-4" />
                </a>
              )
            }
          />
        ) : (
          <StaggerGroup columns={1} className="space-y-4">
            {items.map((notification) => (
              <StaggerItem key={notification.id}>
                <InteractiveCard className="p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <NotificationBadges notification={notification} />
                    <span className="text-xs text-muted">
                      {formatDate(notification.published_on ?? notification.created_at)}
                    </span>
                  </div>
                  <Link href={`/notifications/${notification.id}`} className="mt-3 block">
                    <h2 className="text-lg font-semibold text-ink transition-colors hover:text-brand">
                      {notification.title}
                    </h2>
                  </Link>
                  {notification.body && <p className="mt-1.5 line-clamp-2 text-sm text-muted">{notification.body}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
                    <Link href={`/notifications/${notification.id}`} className="font-medium text-brand hover:underline">
                      Read details
                    </Link>
                    {notification.source_url && (
                      <a
                        href={notification.source_url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="inline-flex items-center gap-1 font-medium text-muted hover:text-ink"
                      >
                        {notification.external_id ? "Official circular (PDF)" : "Original source"}{" "}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </InteractiveCard>
              </StaggerItem>
            ))}
          </StaggerGroup>
        )}
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          buildHref={(p) =>
            buildQuery("/notifications", { q, category, source: source || undefined, page: p > 1 ? p : undefined })
          }
        />
      </div>
    </>
  );
}
