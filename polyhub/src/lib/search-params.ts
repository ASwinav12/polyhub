import type { ResourceListParams } from "@/lib/types";
import { parseRevisionScheme } from "@/lib/revisions";

export type RawSearchParams = Record<string, string | string[] | undefined>;

export function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseResourceParams(sp: RawSearchParams): ResourceListParams {
  const page = Number(first(sp.page));
  return {
    q: first(sp.q),
    course: first(sp.course),
    branch: first(sp.branch),
    revision: parseRevisionScheme(first(sp.revision)) ?? undefined,
    semester: first(sp.semester),
    subject: first(sp.subject),
    type: first(sp.type),
    year: first(sp.year),
    examType: first(sp.exam_type),
    sort: first(sp.sort),
    page: Number.isFinite(page) && page > 0 ? Math.floor(page) : 1,
  };
}

export function buildQuery(base: string, params: Record<string, string | number | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
}

export function pageHref(base: string, params: ResourceListParams, page: number) {
  return buildQuery(base, {
    q: params.q,
    course: params.course,
    branch: params.branch,
    revision: params.revision,
    semester: params.semester,
    subject: params.subject,
    type: params.type,
    year: params.year,
    exam_type: params.examType,
    sort: params.sort,
    page: page > 1 ? page : undefined,
  });
}
