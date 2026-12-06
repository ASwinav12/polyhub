import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CheckCircle2, Eye, HelpCircle, MessageSquare, Search } from "lucide-react";
import { AskDoubtButton } from "@/components/community/ask-doubt-form";
import { PageHeader } from "@/components/layout/page-header";
import { InteractiveCard, StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { getCurrentUser } from "@/lib/auth";
import { PAGE_SIZE } from "@/lib/constants";
import { defaultCourseId, getCatalog, listDoubts } from "@/lib/queries";
import { buildQuery, parseResourceParams } from "@/lib/search-params";
import { timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Doubt Forum" };
export const dynamic = "force-dynamic";

export default async function DoubtsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/doubts");

  const sp = await searchParams;
  const params = parseResourceParams(sp);
  const filter = typeof sp.filter === "string" ? sp.filter : undefined;
  const catalog = await getCatalog();
  const courseId = params.course ?? defaultCourseId(catalog);
  const { items, total } = await listDoubts({ ...params, course: courseId, filter });

  const branches = catalog.branches.filter((branch) => branch.course_id === courseId);
  const semesters = catalog.semesters.filter((semester) => semester.course_id === courseId);
  const subjects = catalog.subjects.filter(
    (subject) =>
      subject.course_id === courseId &&
      (!params.semester || subject.semester_id === params.semester) &&
      (!params.branch || subject.branch_id === params.branch || (subject.branch_id === null && (!subject.applicable_branch_ids || subject.applicable_branch_ids.includes(params.branch)))),
  );

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Community"
            title="Doubt Forum"
            description="Ask a question, get answers from other students, and mark the answer that helped you. Questions and answers are visible to signed-in students only."
            actions={<AskDoubtButton catalog={catalog} defaultCourseId={courseId} />}
          />

          <form className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6" role="search">
            <Field label="Search" htmlFor="doubt-q" className="sm:col-span-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
                <Input id="doubt-q" name="q" defaultValue={params.q ?? ""} placeholder="Search doubts" className="pl-9" />
              </div>
            </Field>
            <Field label="Branch" htmlFor="doubt-branch">
              <Select id="doubt-branch" name="branch" defaultValue={params.branch ?? ""}>
                <option value="">All branches</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Semester" htmlFor="doubt-semester">
              <Select id="doubt-semester" name="semester" defaultValue={params.semester ?? ""}>
                <option value="">All semesters</option>
                {semesters.map((semester) => (
                  <option key={semester.id} value={semester.id}>
                    Semester {semester.number}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Subject" htmlFor="doubt-subject">
              <Select id="doubt-subject" name="subject" defaultValue={params.subject ?? ""}>
                <option value="">All subjects</option>
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.code} — {subject.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status" htmlFor="doubt-filter">
              <Select id="doubt-filter" name="filter" defaultValue={filter ?? ""}>
                <option value="">All questions</option>
                <option value="unanswered">Not solved</option>
                <option value="resolved">Solved</option>
              </Select>
            </Field>
            <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
              <Button type="submit">Apply filters</Button>
              <SessionLink href="/doubts" className="text-sm text-muted hover:text-ink">
                Reset
              </SessionLink>
            </div>
          </form>
        </div>
      </div>

      <div className="container-page py-8 sm:py-10">
        <p className="mb-4 text-sm text-muted">{total === 1 ? "1 question" : `${total.toLocaleString()} questions`}</p>
        {items.length === 0 ? (
          <EmptyState
            icon={<HelpCircle className="h-6 w-6" />}
            title="No doubts match these filters"
            description="Be the first to ask. Include the subject and topic so others can find it."
          />
        ) : (
          <StaggerGroup columns={1} className="space-y-4">
            {items.map((doubt) => (
              <StaggerItem key={doubt.id}>
                <InteractiveCard className="p-5">
                    <div className="flex items-start gap-4">
                      <Avatar name={doubt.author?.display_name} className="mt-0.5 hidden sm:inline-flex" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {doubt.is_resolved ? (
                            <Badge variant="success">
                              <CheckCircle2 className="h-3 w-3" /> Solved
                            </Badge>
                          ) : (
                            <Badge variant="warning">Open</Badge>
                          )}
                          {doubt.subject && <Badge variant="mono">{doubt.subject.code}</Badge>}
                          {doubt.semester && <Badge variant="mono">SEM {doubt.semester.number}</Badge>}
                          {doubt.branch && <Badge variant="mono">{doubt.branch.code}</Badge>}
                          {doubt.is_locked && <Badge variant="neutral">Closed</Badge>}
                        </div>
                        <SessionLink href={`/doubts/${doubt.id}`} className="mt-2.5 block">
                          <h2 className="text-lg font-semibold text-ink transition-colors hover:text-brand">{doubt.title}</h2>
                        </SessionLink>
                        <p className="mt-1 line-clamp-2 text-sm text-muted">{doubt.body}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted">
                          <span>{doubt.author?.display_name ?? "Student"}</span>
                          <span>{timeAgo(doubt.created_at)}</span>
                          <span className="inline-flex items-center gap-1">
                            <MessageSquare className="h-3.5 w-3.5" />
                            {doubt.answer_count ?? 0} answers
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Eye className="h-3.5 w-3.5" />
                            {doubt.view_count}
                          </span>
                        </div>
                      </div>
                    </div>
                </InteractiveCard>
              </StaggerItem>
            ))}
          </StaggerGroup>
        )}

        <Pagination
          page={params.page ?? 1}
          pageSize={PAGE_SIZE}
          total={total}
          buildHref={(page) =>
            buildQuery("/doubts", {
              q: params.q,
              branch: params.branch,
              semester: params.semester,
              subject: params.subject,
              filter,
              page: page > 1 ? page : undefined,
            })
          }
        />
      </div>
    </>
  );
}
