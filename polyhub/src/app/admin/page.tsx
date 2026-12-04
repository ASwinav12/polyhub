import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminConsole } from "@/components/admin/admin-console";
import { getCurrentProfile } from "@/lib/auth";
import { getAdminOverview, getCatalog } from "@/lib/queries";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Admin dashboard" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const { user, role } = await getCurrentProfile();
  if (!user) redirect("/login?next=/admin");

  // Authoritative check in the database, independent of the proxy.
  const supabase = await createServerSupabase();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) redirect("/dashboard?denied=admin");

  const [overview, catalog] = await Promise.all([getAdminOverview(), getCatalog()]);

  return <AdminConsole overview={overview} catalog={catalog} role={role} currentUserId={user.id} />;
}
