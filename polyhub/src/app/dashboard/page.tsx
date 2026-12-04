import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DashboardClient } from "@/components/dashboard/dashboard-client";
import { Skeleton } from "@/components/ui/feedback";
import { getCurrentProfile } from "@/lib/auth";
import { getCatalog, getDashboardData } from "@/lib/queries";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user, profile, role } = await getCurrentProfile();
  if (!user || !profile) redirect("/login?next=/dashboard");

  const sp = await searchParams;
  const supabase = await createServerSupabase();
  const [data, catalog, blocked] = await Promise.all([
    getDashboardData(),
    getCatalog(),
    supabase
      .from("blocked_users")
      .select("blocked:profiles!blocked_users_blocked_id_fkey(id, username, display_name)")
      .eq("blocker_id", user.id),
  ]);
  if (!data) redirect("/login?next=/dashboard");

  const blockedUsers = (blocked.data ?? [])
    .map((row) => (row as { blocked: { id: string; username: string; display_name: string } | null }).blocked)
    .filter((item): item is { id: string; username: string; display_name: string } => Boolean(item));

  return (
    <Suspense fallback={<div className="container-page py-10"><Skeleton className="h-96 w-full" /></div>}>
      <DashboardClient
        profile={profile}
        role={role}
        catalog={catalog}
        data={data}
        blockedUsers={blockedUsers}
        deniedAdmin={sp.denied === "admin"}
      />
    </Suspense>
  );
}
