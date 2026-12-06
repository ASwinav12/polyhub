"use client";

import { Field, Select } from "@/components/ui/form";
import { branchScopeMatches, revisionTitle, type RevisionScheme } from "@/lib/revisions";
import type { Catalog } from "@/lib/types";

export interface AcademicValue {
  courseId: string;
  branchId: string;
  semesterId: string;
  subjectId: string;
}

export function subjectsForSelection(
  catalog: Catalog,
  value: Pick<AcademicValue, "courseId" | "branchId" | "semesterId">,
  revision?: string | null,
) {
  return catalog.subjects.filter(
    (subject) =>
      subject.course_id === value.courseId &&
      (!value.semesterId || subject.semester_id === value.semesterId) &&
      (!revision || subject.revision === revision) &&
      branchScopeMatches(subject, value.branchId),
  );
}

/** Cascading Course -> Branch -> Semester -> Subject selects. */
export function AcademicSelects({
  catalog,
  value,
  onChange,
  showSubject = true,
  subjectOptional = true,
  errors,
  disabled = false,
  revision,
  onRevisionChange,
}: {
  catalog: Catalog;
  value: AcademicValue;
  onChange: (next: AcademicValue) => void;
  showSubject?: boolean;
  subjectOptional?: boolean;
  errors?: Partial<Record<keyof AcademicValue, string>>;
  disabled?: boolean;
  revision?: RevisionScheme | string;
  onRevisionChange?: (revision: RevisionScheme) => void;
}) {
  const branches = catalog.branches.filter((b) => b.course_id === value.courseId);
  const semesters = catalog.semesters.filter((s) => s.course_id === value.courseId);
  const subjects = subjectsForSelection(catalog, value, revision);
  const revisions = Array.from(new Set(catalog.subjects.map((s) => s.revision))).sort();
  const branchCodes = Object.fromEntries(catalog.branches.map((b) => [b.id, b.code]));

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Course" htmlFor="ac-course" required error={errors?.courseId}>
        <Select
          id="ac-course"
          value={value.courseId}
          disabled={disabled}
          onChange={(event) => onChange({ courseId: event.target.value, branchId: "", semesterId: "", subjectId: "" })}
        >
          <option value="">Select a course</option>
          {catalog.courses.map((course) => (
            <option key={course.id} value={course.id}>
              {course.name}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Branch" htmlFor="ac-branch" hint="Leave empty for subjects common to all branches" error={errors?.branchId}>
        <Select
          id="ac-branch"
          value={value.branchId}
          disabled={disabled || !value.courseId}
          onChange={(event) => onChange({ ...value, branchId: event.target.value, subjectId: "" })}
        >
          <option value="">Common to all branches</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name} ({branch.code})
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Semester" htmlFor="ac-semester" required error={errors?.semesterId}>
        <Select
          id="ac-semester"
          value={value.semesterId}
          disabled={disabled || !value.courseId}
          onChange={(event) => onChange({ ...value, semesterId: event.target.value, subjectId: "" })}
        >
          <option value="">Select a semester</option>
          {semesters.map((semester) => (
            <option key={semester.id} value={semester.id}>
              Semester {semester.number}
            </option>
          ))}
        </Select>
      </Field>

      {onRevisionChange && (
        <Field label="Revision scheme" htmlFor="ac-revision" hint="Your curriculum revision year">
          <Select
            id="ac-revision"
            value={revision ?? ""}
            disabled={disabled || !value.courseId}
            onChange={(event) => onRevisionChange(event.target.value as RevisionScheme)}
          >
            {!revision && <option value="">Select revision</option>}
            {revisions.map((rev) => (
              <option key={rev} value={rev}>
                {revisionTitle(rev)}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {showSubject && (
        <Field
          label="Subject"
          htmlFor="ac-subject"
          hint={subjectOptional ? "Not listed? Leave empty and enter the code below" : undefined}
          error={errors?.subjectId}
        >
          <Select
            id="ac-subject"
            value={value.subjectId}
            disabled={disabled || !value.semesterId}
            onChange={(event) => onChange({ ...value, subjectId: event.target.value })}
          >
            <option value="">{subjectOptional ? "Not listed / choose later" : "Select a subject"}</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.code} — {subject.name}
                {!revision && revisions.length > 1 ? ` [Rev ${subject.revision}]` : ""}
                {subject.applicable_branch_ids?.length
                  ? ` (${subject.applicable_branch_ids.map((id) => branchCodes[id] ?? "").filter(Boolean).join("/")})`
                  : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </div>
  );
}
