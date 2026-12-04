"use client";

import { Field, Select } from "@/components/ui/form";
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
) {
  return catalog.subjects.filter(
    (subject) =>
      subject.course_id === value.courseId &&
      (!value.semesterId || subject.semester_id === value.semesterId) &&
      (!value.branchId || subject.branch_id === value.branchId || subject.branch_id === null),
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
}: {
  catalog: Catalog;
  value: AcademicValue;
  onChange: (next: AcademicValue) => void;
  showSubject?: boolean;
  subjectOptional?: boolean;
  errors?: Partial<Record<keyof AcademicValue, string>>;
  disabled?: boolean;
}) {
  const branches = catalog.branches.filter((b) => b.course_id === value.courseId);
  const semesters = catalog.semesters.filter((s) => s.course_id === value.courseId);
  const subjects = subjectsForSelection(catalog, value);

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
              </option>
            ))}
          </Select>
        </Field>
      )}
    </div>
  );
}
