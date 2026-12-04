import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ContributionForm } from "@/components/contribute/contribution-form";
import { PageHeader } from "@/components/layout/page-header";
import { getCurrentUser } from "@/lib/auth";
import { defaultCourseId, getCatalog, SUBMISSION_SELECT } from "@/lib/queries";
import { createServerSupabase } from "@/lib/supabase/server";
import type { Submission } from "@/lib/types";
import { isUuid } from "@/lib/utils";

export const metadata: Metadata = { title: "Contribute material" };
export const dynamic = "force-dynamic";

export default async function ContributePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/contribute");

  const sp = await searchParams;
  const editId = typeof sp.edit === "string" && isUuid(sp.edit) ? sp.edit : null;
  const catalog = await getCatalog();

  let existing: Submission | null = null;
  if (editId) {
    const supabase = await createServerSupabase();
    const { data } = await supabase.from("student_submissions").select(SUBMISSION_SELECT).eq("id", editId).maybeSingle();
    if (data && data.user_id === user.id && (data.status === "pending" || data.status === "needs_correction")) {
      existing = data as unknown as Submission;
    }
  }

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Contribute"
            title={existing ? "Update your submission" : "Share study material"}
            description="Upload a PDF and let the automatic analysis suggest where it belongs. A moderator verifies every upload before it is published."
          />
        </div>
      </div>
      <div className="container-page py-8 sm:py-10">
        <ContributionForm catalog={catalog} defaultCourseId={defaultCourseId(catalog)} existing={existing} />
      </div>
    </>
  );
}
