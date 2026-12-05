import { Rss, ShieldCheck, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { NOTIFICATION_CATEGORY_LABELS } from "@/lib/constants";
import type { UniversityNotification } from "@/lib/types";

type BadgeFields = Pick<
  UniversityNotification,
  "is_official" | "category" | "external_id" | "reference_no" | "upstream_type"
>;

/** Truthful origin badges: live-mirrored SBTE items are distinguished from admin-verified ones. */
export function NotificationBadges({
  notification,
  detail = false,
}: {
  notification: BadgeFields;
  detail?: boolean;
}) {
  return (
    <>
      {notification.external_id ? (
        <Badge variant="success">
          <Rss className="h-3 w-3" />
          {detail ? "Official · mirrored from SBTE Kerala" : "Official · SBTE live"}
        </Badge>
      ) : notification.is_official ? (
        <Badge variant="success">
          <ShieldCheck className="h-3 w-3" />
          {detail ? "Official · verified by administrators" : "Official · verified"}
        </Badge>
      ) : (
        <Badge variant="warning">
          <Users className="h-3 w-3" />
          {detail ? "Community submitted · not independently verified" : "Community submitted"}
        </Badge>
      )}
      <Badge variant="neutral">{NOTIFICATION_CATEGORY_LABELS[notification.category]}</Badge>
      {notification.reference_no && <Badge variant="mono">{notification.reference_no}</Badge>}
      {notification.upstream_type === "news" && <Badge variant="neutral">SBTE news</Badge>}
    </>
  );
}
