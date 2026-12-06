import Link from "next/link";
import { Calendar, Download, ExternalLink, FileText, ShieldCheck, Tag, User } from "lucide-react";
import { BookmarkButton } from "@/components/resources/bookmark-button";
import { DownloadButton } from "@/components/resources/download-button";
import { PdfPreview } from "@/components/resources/pdf-preview";
import { ReportButton } from "@/components/resources/report-dialog";
import { ShareButton } from "@/components/resources/share-button";
import { ResourceCard, resourceTypeLabel } from "@/components/resources/resource-card";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { RESOURCE_ROUTES, type ResourceKind } from "@/lib/constants";
import { INGESTION_SOURCES, isIngestionSourceId } from "@/lib/ingestion/config";
import { branchScopeLabel, revisionTitle } from "@/lib/revisions";
import type { ImportantQuestion, Material, Paper } from "@/lib/types";
import { formatBytes, formatCount, formatDate, publicFileUrl } from "@/lib/utils";

type Resource = Material | Paper | ImportantQuestion;

export function ResourceDetail({
  kind,
  resource,
  related,
  bookmarked,
}: {
  kind: ResourceKind;
  resource: Resource;
  related: Resource[];
  bookmarked: boolean;
}) {
  const route = RESOURCE_ROUTES[kind];
  const paper = kind === "paper" ? (resource as Paper) : null;
  const textContent = kind === "important_question" ? (resource as ImportantQuestion).content : null;
  const fileUrl = resource.file_path ? publicFileUrl("materials", resource.file_path) : null;
  const downloadName = `${resource.subject_code ?? "polyhub"}-${resource.title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  const typeLabel = resourceTypeLabel(kind, resource);
  const scopeLabel = branchScopeLabel(resource, resource.course?.branches ?? []);
  const scopeBadge = resource.branch
    ? resource.branch.code
    : scopeLabel.startsWith("Shared: ")
      ? `SHARED · ${scopeLabel.slice(8)}`
      : "COMMON";

  const facts = [
    {
      label: "Subject",
      value: resource.subject
        ? `${resource.subject.code} · ${resource.subject.name}`
        : (resource.subject_code ?? "Not specified"),
    },
    { label: "Course", value: resource.course?.name ?? "—" },
    { label: "Revision", value: revisionTitle(resource.revision) },
    {
      label: resource.applicable_branch_ids?.length ? "Applicable branches" : "Branch",
      value: resource.branch
        ? `${resource.branch.name} (${resource.branch.code})`
        : scopeLabel === "All branches"
          ? "Common to all branches"
          : scopeLabel.replace("Shared: ", "Shared across "),
    },
    { label: "Semester", value: resource.semester ? `Semester ${resource.semester.number}` : "—" },
    ...(paper
      ? [
          { label: "Exam session", value: paper.exam_session ?? "—" },
          { label: "Exam year", value: String(paper.exam_year ?? "—") },
          { label: "Exam type", value: paper.exam_type },
        ]
      : [{ label: "Academic year", value: (resource as Material | ImportantQuestion).academic_year ?? "—" }]),
    { label: "Type", value: typeLabel },
    { label: "File size", value: resource.file_size ? formatBytes(resource.file_size) : "—" },
    { label: "Pages", value: resource.page_count ? String(resource.page_count) : "—" },
    { label: "Uploaded", value: formatDate(resource.created_at) },
  ];

  return (
    <div className="container-page py-8 sm:py-10">
      <nav className="mb-6 flex flex-wrap items-center gap-1.5 text-sm text-muted" aria-label="Breadcrumb">
        <Link href="/" className="hover:text-ink">
          Home
        </Link>
        <span>/</span>
        <Link href={route.list} className="hover:text-ink">
          {route.label}
        </Link>
        <span>/</span>
        <span className="truncate text-ink">{resource.title}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="brand">{typeLabel}</Badge>
            {resource.is_verified && (
              <Badge variant="success">
                <ShieldCheck className="h-3 w-3" /> Verified by moderators
              </Badge>
            )}
            {resource.subject ? (
              <Badge variant="mono">{resource.subject.code}</Badge>
            ) : resource.subject_code ? (
              <Badge variant="mono">{resource.subject_code}</Badge>
            ) : null}
            {resource.semester && <Badge variant="mono">SEM {resource.semester.number}</Badge>}
            <Badge variant="neutral">{revisionTitle(resource.revision)}</Badge>
            <Badge variant="mono" title={scopeLabel}>
              {scopeBadge}
            </Badge>
          </div>

          <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink sm:text-3xl">{resource.title}</h1>
          <p className="mt-3 leading-relaxed text-muted">
            {resource.description || "No description was provided for this resource."}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            {fileUrl && (
              <>
                <DownloadButton
                  kind={kind}
                  id={resource.id}
                  filePath={resource.file_path!}
                  fileName={`${downloadName}.pdf`}
                  size="lg"
                />
                <PdfPreview url={fileUrl} title={resource.title} />
              </>
            )}
            <BookmarkButton kind={kind} id={resource.id} initial={bookmarked} showLabel />
            <ShareButton title={resource.title} showLabel />
            <ReportButton targetType={kind} targetId={resource.id} variant="ghost" label="Report" />
          </div>

          <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
            {facts.map((fact) => (
              <div key={fact.label}>
                <dt className="text-xs text-muted">{fact.label}</dt>
                <dd className="mt-1 text-sm font-medium text-ink">{fact.value}</dd>
              </div>
            ))}
          </dl>

          {textContent && (
            <section className="mt-8">
              <h2 className="text-lg font-semibold text-ink">Questions</h2>
              <div className="mt-3 rounded-2xl border border-line bg-surface p-5 whitespace-pre-line leading-relaxed text-ink/90">
                {textContent}
              </div>
            </section>
          )}

          {fileUrl && (
            <section className="mt-8">
              <h2 className="text-lg font-semibold text-ink">Document preview</h2>
              <div className="mt-3 h-[70vh] overflow-hidden rounded-2xl border border-line bg-surface-2">
                <iframe src={`${fileUrl}#view=FitH`} title={`Preview of ${resource.title}`} className="h-full w-full" loading="lazy" />
              </div>
              <p className="mt-2 text-xs text-muted">
                The preview uses your browser’s built-in PDF viewer. On phones it may download the file instead.
              </p>
            </section>
          )}
        </div>

        <aside className="space-y-5">
          <Card className="p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <FileText className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">
                  {resource.file_name ?? (textContent ? "Text only" : "Document")}
                </p>
                <p className="text-xs text-muted">{resource.file_size ? formatBytes(resource.file_size) : "No file attached"}</p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm">
              <div className="flex items-center gap-2 text-muted">
                <Download className="h-4 w-4" />
                <span>
                  <strong className="text-ink">{formatCount(resource.download_count)}</strong> downloads
                </span>
              </div>
              <div className="flex items-center gap-2 text-muted">
                <Calendar className="h-4 w-4" />
                <span>{formatDate(resource.created_at)}</span>
              </div>
              <div className="flex items-center gap-2 text-muted">
                <User className="h-4 w-4" />
                <span className="truncate">{resource.contributor_name ?? "Anonymous"}</span>
              </div>
              <div className="flex items-center gap-2 text-muted">
                <Tag className="h-4 w-4" />
                <span className="truncate">{typeLabel}</span>
              </div>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-ink">About verification</h2>
            {resource.source_url ? (
              <div className="mt-2 space-y-2 text-sm leading-relaxed text-muted">
                <p>
                  Automatically ingested from{" "}
                  <strong className="font-medium text-ink">
                    {isIngestionSourceId(resource.ingestion_source)
                      ? INGESTION_SOURCES[resource.ingestion_source].institution
                      : (resource.contributor_name ?? "a verified educational source")}
                  </strong>
                  , checked against the {revisionTitle(resource.revision)} syllabus, PDF integrity and duplicates, and published by PolyHub
                  moderation.
                </p>
                {resource.synced_at && <p className="text-xs">Source synced {formatDate(resource.synced_at)}.</p>}
                <a
                  href={resource.source_url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                >
                  View original document <ExternalLink className="h-3 w-3" />
                </a>
                <p className="text-xs">Copyright remains with the source institution. Report any issue for review.</p>
              </div>
            ) : (
              <p className="mt-2 text-sm leading-relaxed text-muted">
                This resource was submitted by a student and reviewed by a moderator before being published. If something
                is wrong with it, use the report button and it will be re-checked.
              </p>
            )}
          </Card>

          {related.length > 0 && (
            <div>
              <h2 className="mb-3 text-sm font-semibold text-ink">More in this subject</h2>
              <div className="space-y-3">
                {related.map((item) => (
                  <ResourceCard key={item.id} kind={kind} resource={item} />
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
