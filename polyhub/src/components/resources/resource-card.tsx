import Link from "next/link";
import { Download, ShieldCheck } from "lucide-react";
import { InteractiveCard } from "@/components/motion/docker-motion";
import { BookmarkButton } from "@/components/resources/bookmark-button";
import { ShareButton } from "@/components/resources/share-button";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { EXAM_TYPE_LABELS, MATERIAL_TYPE_LABELS, RESOURCE_ROUTES, type ResourceKind } from "@/lib/constants";
import { branchScopeLabel, revisionBadgeLabel, revisionTitle } from "@/lib/revisions";
import type { ImportantQuestion, Material, Paper } from "@/lib/types";
import { formatCount, formatDate } from "@/lib/utils";

type Resource = Material | Paper | ImportantQuestion;

export function resourceTypeLabel(kind: ResourceKind, resource: Resource) {
  if (kind === "paper") {
    const paper = resource as Paper;
    return `${EXAM_TYPE_LABELS[paper.exam_type] ?? "Regular"} paper`;
  }
  if (kind === "important_question") return "Important questions";
  return MATERIAL_TYPE_LABELS[(resource as Material).material_type] ?? "Material";
}

export function ResourceCard({
  kind,
  resource,
  bookmarked = false,
}: {
  kind: ResourceKind;
  resource: Resource;
  bookmarked?: boolean;
}) {
  const href = `${RESOURCE_ROUTES[kind].detail}/${resource.id}`;
  const typeLabel = resourceTypeLabel(kind, resource);
  const rev = revisionBadgeLabel(resource.revision);
  const scope = branchScopeLabel(resource, resource.course?.branches ?? []);
  const scopedCodes = scope.startsWith("Shared: ") ? scope.slice(8) : null;

  return (
    <InteractiveCard className="group flex h-full flex-col">
      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="brand">{typeLabel}</Badge>
            {rev && (
              <Badge variant="neutral" title={revisionTitle(resource.revision)}>
                {rev}
              </Badge>
            )}
          </div>
          {resource.is_verified && (
            <Badge variant="success">
              <ShieldCheck className="h-3 w-3" /> Verified
            </Badge>
          )}
        </div>

        <Link href={href} className="mt-3 block">
          <h3 className="line-clamp-2 text-base font-semibold text-ink transition-colors group-hover:text-brand">
            {resource.title}
          </h3>
        </Link>
        <p className="mt-1.5 line-clamp-2 text-sm text-muted">{resource.description || "No description provided."}</p>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {resource.subject ? (
            <Badge variant="mono">{resource.subject.code}</Badge>
          ) : resource.subject_code ? (
            <Badge variant="mono">{resource.subject_code}</Badge>
          ) : null}
          {resource.semester && <Badge variant="mono">SEM {resource.semester.number}</Badge>}
          <Badge variant="mono" title={scope} className={scopedCodes ? "border-brand/25 bg-brand/5 text-ink" : undefined}>
            {resource.branch ? resource.branch.code : scopedCodes ? `SHARED · ${scopedCodes}` : "COMMON"}
          </Badge>
          {kind === "paper" && <Badge variant="mono">{(resource as Paper).exam_year}</Badge>}
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 pt-4 text-xs text-muted">
          <span className="truncate">{resource.contributor_name ? `by ${resource.contributor_name}` : "Anonymous"}</span>
          <span className="shrink-0">{formatDate(resource.created_at)}</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
        <span className="inline-flex items-center gap-1 text-xs text-muted">
          <Download className="h-3.5 w-3.5" />
          {formatCount(resource.download_count)}
        </span>
        <div className="flex items-center gap-0.5">
          <BookmarkButton kind={kind} id={resource.id} initial={bookmarked} />
          <ShareButton title={resource.title} />
          <Link href={href} className={buttonClasses({ variant: "subtle", size: "sm" })}>
            View
          </Link>
        </div>
      </div>
    </InteractiveCard>
  );
}
