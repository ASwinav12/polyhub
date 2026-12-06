import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminConsole } from "@/components/admin/admin-console";
import { isAdminTab } from "@/lib/admin-tabs";
import { getCurrentProfile } from "@/lib/auth";
import { getAdminOverview, getCatalog } from "@/lib/queries";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Admin dashboard" };
export const dynamic = "force-dynamic";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const requestedTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const { user, role } = await getCurrentProfile();
  if (!user) {
    const next = isAdminTab(requestedTab) ? `/admin?tab=${requestedTab}` : "/admin";
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }

  // Authoritative check in the database, independent of the proxy.
  const supabase = await createServerSupabase();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) redirect("/dashboard?denied=admin");

  const [overview, catalog] = await Promise.all([getAdminOverview(), getCatalog()]);

  return (
    <AdminConsole
      overview={overview}
      catalog={catalog}
      role={role}
      currentUserId={user.id}
      initialTab={isAdminTab(requestedTab) ? requestedTab : "overview"}
    />
  );
}
