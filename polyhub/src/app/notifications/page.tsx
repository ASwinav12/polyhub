import type { Metadata } from "next";
import Link from "next/link";
import { Bell, ExternalLink, ShieldCheck, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { InteractiveCard, StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Button } from "@/components/ui/button";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS, PAGE_SIZE } from "@/lib/constants";
import { listNotifications } from "@/lib/queries";
import { buildQuery, first } from "@/lib/search-params";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "University Notifications" };
export const dynamic = "force-dynamic";

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = first(sp.q);
  const category = first(sp.category);
  const page = Math.max(1, Number(first(sp.page)) || 1);
  const { items, total } = await listNotifications({ q, category, page });

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Updates"
            title="University Notifications"
            description="Exam notifications, timetables, results, registration deadlines and circulars. Official items always link to the original source."
          />
          <form className="mt-6 flex flex-col gap-3 sm:flex-row" role="search">
            <Field label="Search" htmlFor="notif-q" className="flex-1">
              <Input id="notif-q" name="q" defaultValue={q ?? ""} placeholder="Search notifications" />
            </Field>
            <Field label="Category" htmlFor="notif-category" className="sm:w-60">
              <Select id="notif-category" name="category" defaultValue={category ?? ""}>
                <option value="">All categories</option>
                {NOTIFICATION_CATEGORIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end">
              <Button type="submit">Filter</Button>
            </div>
          </form>
        </div>
      </div>

      <div className="container-page py-8 sm:py-10">
        <p className="mb-4 text-sm text-muted">{total === 1 ? "1 notification" : `${total.toLocaleString()} notifications`}</p>
        {items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-6 w-6" />}
            title="No notifications yet"
            description="Notifications appear here once administrators publish them from an official source."
          />
        ) : (
          <StaggerGroup columns={1} className="space-y-4">
            {items.map((notification) => (
              <StaggerItem key={notification.id}>
                <InteractiveCard className="p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    {notification.is_official ? (
                      <Badge variant="success">
                        <ShieldCheck className="h-3 w-3" /> Official · verified
                      </Badge>
                    ) : (
                      <Badge variant="warning">
                        <Users className="h-3 w-3" /> Community submitted
                      </Badge>
                    )}
                    <Badge variant="neutral">{NOTIFICATION_CATEGORY_LABELS[notification.category]}</Badge>
                    <span className="text-xs text-muted">{formatDate(notification.published_on ?? notification.created_at)}</span>
                  </div>
                  <Link href={`/notifications/${notification.id}`} className="mt-3 block">
                    <h2 className="text-lg font-semibold text-ink transition-colors hover:text-brand">{notification.title}</h2>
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
                        className="inline-flex items-center gap-1 text-muted hover:text-ink"
                      >
                        Original source <ExternalLink className="h-3.5 w-3.5" />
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
          buildHref={(p) => buildQuery("/notifications", { q, category, page: p > 1 ? p : undefined })}
        />
      </div>
    </>
  );
}
