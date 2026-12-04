import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarClock, ExternalLink, ShieldCheck, Users } from "lucide-react";
import { ReportButton } from "@/components/resources/report-dialog";
import { ShareButton } from "@/components/resources/share-button";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NOTIFICATION_CATEGORY_LABELS } from "@/lib/constants";
import { getNotification } from "@/lib/queries";
import { formatDate, isUuid } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Not found" };
  const notification = await getNotification(id);
  return notification ? { title: notification.title } : { title: "Not found" };
}

export default async function NotificationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const notification = await getNotification(id);
  if (!notification || notification.status !== "approved") notFound();

  return (
    <div className="container-page max-w-3xl py-8 sm:py-12">
      <Link href="/notifications" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> All notifications
      </Link>

      <Card className="mt-4 p-6 sm:p-8">
        <div className="flex flex-wrap items-center gap-2">
          {notification.is_official ? (
            <Badge variant="success">
              <ShieldCheck className="h-3 w-3" /> Official · verified by administrators
            </Badge>
          ) : (
            <Badge variant="warning">
              <Users className="h-3 w-3" /> Community submitted · not independently verified
            </Badge>
          )}
          <Badge variant="neutral">{NOTIFICATION_CATEGORY_LABELS[notification.category]}</Badge>
        </div>

        <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink sm:text-3xl">{notification.title}</h1>

        <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
          <div className="flex items-center gap-1.5">
            <CalendarClock className="h-4 w-4" />
            <dt className="sr-only">Published</dt>
            <dd>Published {formatDate(notification.published_on ?? notification.created_at)}</dd>
          </div>
          {notification.source_name && (
            <div>
              <dt className="sr-only">Source</dt>
              <dd>Source: {notification.source_name}</dd>
            </div>
          )}
        </dl>

        {notification.body && (
          <div className="mt-6 whitespace-pre-line leading-relaxed text-ink/90">{notification.body}</div>
        )}

        {notification.source_url && (
          <div className="mt-6 rounded-xl border border-line bg-surface-2 p-4">
            <p className="text-sm font-medium text-ink">Original announcement</p>
            <p className="mt-1 text-sm text-muted">
              Always confirm important dates on the official website. The link below opens the source in a new tab.
            </p>
            <a
              href={notification.source_url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className={buttonClasses({ variant: "secondary", size: "sm", className: "mt-3" })}
            >
              Open source <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        <div className="mt-6 flex items-center gap-1 border-t border-line pt-4">
          <ShareButton title={notification.title} showLabel />
          <ReportButton targetType="notification" targetId={notification.id} variant="ghost" label="Report" />
        </div>
      </Card>

      <p className="mt-4 text-xs text-muted">
        PolyHub never generates notifications automatically. Items are published by administrators with a link to where the
        information was found.
      </p>
    </div>
  );
}
