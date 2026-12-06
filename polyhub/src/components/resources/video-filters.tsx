"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Spinner } from "@/components/ui/feedback";
import { buildQuery } from "@/lib/search-params";
import type { Catalog, ResourceListParams } from "@/lib/types";
import { cn } from "@/lib/utils";

export function VideoFilters({
  catalog,
  params,
  courseId,
}: {
  catalog: Catalog;
  params: ResourceListParams;
  courseId: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState(params.q ?? "");
  const [open, setOpen] = useState(false);

  // Keep the input in sync with browser navigation without an extra effect render.
  const [previousQuery, setPreviousQuery] = useState(params.q);
  if (previousQuery !== params.q) {
    setPreviousQuery(params.q);
    setSearch(params.q ?? "");
  }

  const branches = useMemo(() => catalog.branches.filter((b) => b.course_id === courseId), [catalog.branches, courseId]);
  const semesters = useMemo(() => catalog.semesters.filter((s) => s.course_id === courseId), [catalog.semesters, courseId]);
  const subjects = useMemo(
    () =>
      catalog.subjects.filter(
        (s) =>
          s.course_id === courseId &&
          (!params.semester || s.semester_id === params.semester) &&
          (!params.branch || s.branch_id === params.branch || (s.branch_id === null && (!s.applicable_branch_ids || s.applicable_branch_ids.includes(params.branch)))),
      ),
    [catalog.subjects, courseId, params.semester, params.branch],
  );

  function apply(next: Partial<ResourceListParams>) {
    const merged = { ...params, ...next, page: 1 };
    startTransition(() => {
      router.push(
        buildQuery(pathname, {
          q: merged.q,
          course: merged.course,
          branch: merged.branch,
          semester: merged.semester,
          subject: merged.subject,
        }),
      );
    });
  }

  useEffect(() => {
    const current = params.q ?? "";
    if (search === current) return;
    const timer = window.setTimeout(() => apply({ q: search || undefined }), 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const hasFilters = Boolean(params.q || params.branch || params.semester || params.subject);

  return (
    <div className="surface-card p-4 lg:sticky lg:top-20">
      <div className="flex items-center justify-between gap-2 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex flex-1 items-center gap-2 text-sm font-medium text-ink"
          aria-expanded={open}
        >
          <SlidersHorizontal className="h-4 w-4 text-brand" />
          Filters
          {hasFilters && <span className="h-2 w-2 rounded-full bg-brand" />}
        </button>
        {pending && <Spinner className="text-muted" />}
      </div>

      <div className={cn("mt-4 space-y-4 lg:mt-0 lg:block", open ? "block" : "hidden")}>
        <Field label="Search" htmlFor="video-q">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input
              id="video-q"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Topic or subject"
              className="pl-9"
            />
          </div>
        </Field>

        <Field label="Branch" htmlFor="video-branch">
          <Select
            id="video-branch"
            value={params.branch ?? ""}
            onChange={(event) => apply({ branch: event.target.value || undefined, subject: undefined })}
          >
            <option value="">All branches</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name} ({branch.code})
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Semester" htmlFor="video-semester">
          <Select
            id="video-semester"
            value={params.semester ?? ""}
            onChange={(event) => apply({ semester: event.target.value || undefined, subject: undefined })}
          >
            <option value="">All semesters</option>
            {semesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                Semester {semester.number}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Subject" htmlFor="video-subject">
          <Select
            id="video-subject"
            value={params.subject ?? ""}
            onChange={(event) => apply({ subject: event.target.value || undefined })}
          >
            <option value="">All subjects</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.code} — {subject.name}
              </option>
            ))}
          </Select>
        </Field>

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => {
              setSearch("");
              apply({ q: undefined, branch: undefined, semester: undefined, subject: undefined });
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear filters
          </Button>
        )}
      </div>
    </div>
  );
}
