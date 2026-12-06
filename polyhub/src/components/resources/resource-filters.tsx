"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Spinner } from "@/components/ui/feedback";
import { EXAM_TYPES, LIBRARY_TYPES, MATERIAL_TYPE_LABELS, SORT_OPTIONS, academicYearOptions } from "@/lib/constants";
import { REVISION_SCHEMES, REVISION_SCHEME_META, branchScopeMatches, parseRevisionScheme } from "@/lib/revisions";
import { buildQuery } from "@/lib/search-params";
import type { Catalog, ResourceListParams } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ResourceFilters({
  kind,
  catalog,
  params,
  courseId,
}: {
  kind: "material" | "paper" | "important_question";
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
  const semesters = useMemo(
    () => catalog.semesters.filter((s) => s.course_id === courseId),
    [catalog.semesters, courseId],
  );
  const subjects = useMemo(
    () =>
      catalog.subjects.filter(
        (s) =>
          s.course_id === courseId &&
          (!params.semester || s.semester_id === params.semester) &&
          (!params.revision || s.revision === params.revision) &&
          branchScopeMatches(s, params.branch),
      ),
    [catalog.subjects, courseId, params.semester, params.branch, params.revision],
  );

  const years = useMemo(() => academicYearOptions(6), []);
  const examYears = useMemo(() => {
    const current = new Date().getFullYear();
    return Array.from({ length: 8 }, (_, i) => String(current - i));
  }, []);

  function apply(next: Partial<ResourceListParams>) {
    const merged = { ...params, ...next, page: 1 };
    startTransition(() => {
      router.push(
        buildQuery(pathname, {
          q: merged.q,
          revision: merged.revision,
          course: merged.course,
          branch: merged.branch,
          semester: merged.semester,
          subject: merged.subject,
          type: merged.type,
          year: merged.year,
          exam_type: merged.examType,
          sort: merged.sort,
        }),
      );
    });
  }

  // Debounced free-text search.
  useEffect(() => {
    const current = params.q ?? "";
    if (search === current) return;
    const timer = window.setTimeout(() => apply({ q: search || undefined }), 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const hasFilters = Boolean(
    params.q || params.revision || params.branch || params.semester || params.subject || params.type || params.year || params.examType,
  );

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
        <Field label="Search" htmlFor="filter-q">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input
              id="filter-q"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Title, topic or subject code"
              className="pl-9"
            />
          </div>
        </Field>

        {catalog.courses.length > 1 && (
          <Field label="Course" htmlFor="filter-course">
            <Select
              id="filter-course"
              value={courseId}
              onChange={(event) =>
                apply({ course: event.target.value, branch: undefined, semester: undefined, subject: undefined })
              }
            >
              {catalog.courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                </option>
              ))}
            </Select>
          </Field>
        )}

        <Field label="Revision scheme" htmlFor="filter-revision">
          <Select
            id="filter-revision"
            value={params.revision ?? ""}
            onChange={(event) =>
              apply({ revision: parseRevisionScheme(event.target.value) ?? undefined, subject: undefined })
            }
          >
            <option value="">All revisions</option>
            {REVISION_SCHEMES.map((scheme) => (
              <option key={scheme} value={scheme}>
                {REVISION_SCHEME_META[scheme].label}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Branch" htmlFor="filter-branch">
          <Select
            id="filter-branch"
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

        <Field label="Semester" htmlFor="filter-semester">
          <Select
            id="filter-semester"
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

        <Field label="Subject" htmlFor="filter-subject">
          <Select
            id="filter-subject"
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

        {kind === "material" && (
          <Field label="Material type" htmlFor="filter-type">
            <Select
              id="filter-type"
              value={params.type ?? ""}
              onChange={(event) => apply({ type: event.target.value || undefined })}
            >
              <option value="">All types</option>
              {LIBRARY_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {MATERIAL_TYPE_LABELS[type.value]}
                </option>
              ))}
            </Select>
          </Field>
        )}

        {kind === "paper" ? (
          <>
            <Field label="Exam type" htmlFor="filter-exam-type">
              <Select
                id="filter-exam-type"
                value={params.examType ?? ""}
                onChange={(event) => apply({ examType: event.target.value || undefined })}
              >
                <option value="">All exam types</option>
                {EXAM_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Exam year" htmlFor="filter-year">
              <Select
                id="filter-year"
                value={params.year ?? ""}
                onChange={(event) => apply({ year: event.target.value || undefined })}
              >
                <option value="">Any year</option>
                {examYears.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : (
          <Field label="Academic year" htmlFor="filter-year">
            <Select
              id="filter-year"
              value={params.year ?? ""}
              onChange={(event) => apply({ year: event.target.value || undefined })}
            >
              <option value="">Any year</option>
              {years.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </Select>
          </Field>
        )}

        <Field label="Sort by" htmlFor="filter-sort">
          <Select
            id="filter-sort"
            value={params.sort ?? "newest"}
            onChange={(event) => apply({ sort: event.target.value })}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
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
              apply({
                q: undefined,
                revision: undefined,
                branch: undefined,
                semester: undefined,
                subject: undefined,
                type: undefined,
                year: undefined,
                examType: undefined,
              });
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
