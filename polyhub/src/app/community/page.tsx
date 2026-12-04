import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CommunityBrowser } from "@/components/community/community-browser";
import { PageHeader } from "@/components/layout/page-header";
import { getCurrentUser } from "@/lib/auth";
import { listGroups } from "@/lib/queries";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Student Community" };
export const dynamic = "force-dynamic";

export default async function CommunityPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/community");

  const supabase = await createServerSupabase();
  const [groups, memberships] = await Promise.all([
    listGroups(),
    supabase.from("group_memberships").select("group_id").eq("user_id", user.id),
  ]);

  return (
    <>
      <div className="border-b border-line bg-bg-2">
        <div className="container-page py-10 sm:py-12">
          <PageHeader
            eyebrow="Community"
            title="Discussion Rooms"
            description="Public rooms for general talk, semesters and common subjects. Chat live with other signed-in students. There is no private messaging, and moderators can review reported messages."
          />
        </div>
      </div>
      <div className="container-page py-8 sm:py-10">
        <CommunityBrowser groups={groups} joinedIds={(memberships.data ?? []).map((m) => m.group_id)} isAuthenticated />
      </div>
    </>
  );
}
