import Link from "next/link";
import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ChatRoom } from "@/components/community/chat-room";
import { Badge } from "@/components/ui/badge";
import { getCurrentUser } from "@/lib/auth";
import { getGroup, listGroups, listMessages } from "@/lib/queries";
import { createServerSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const group = await getGroup(slug);
  return group ? { title: `${group.name} · Community` } : { title: "Room not found" };
}

export default async function CommunityRoomPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/community/${slug}`)}`);

  const group = await getGroup(slug);
  if (!group || !group.is_active) notFound();

  const supabase = await createServerSupabase();
  const [messages, blocked, allGroups] = await Promise.all([
    listMessages(group.id),
    supabase.from("blocked_users").select("blocked_id").eq("blocker_id", user.id),
    listGroups(),
  ]);
  const others = allGroups.filter((item) => item.id !== group.id).slice(0, 8);

  return (
    <div className="container-page py-6 sm:py-8">
      <SessionLink href="/community" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> All rooms
      </SessionLink>

      <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_260px]">
        <ChatRoom group={group} initialMessages={messages} blockedIds={(blocked.data ?? []).map((row) => row.blocked_id)} />

        <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-2xl border border-line bg-surface p-4">
            <h2 className="text-sm font-semibold text-ink">About this room</h2>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge variant="neutral">{group.group_type}</Badge>
              {group.semester && <Badge variant="mono">SEM {group.semester.number}</Badge>}
              {group.subject && <Badge variant="mono">{group.subject.code}</Badge>}
              {group.branch && <Badge variant="mono">{group.branch.code}</Badge>}
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              {group.description || "Open discussion for signed-in students."}
            </p>
            {group.subject && (
              <Link
                href={`/materials?subject=${group.subject.id}`}
                className="mt-3 inline-block text-sm font-medium text-brand hover:underline"
              >
                Browse materials for {group.subject.code}
              </Link>
            )}
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4">
            <h2 className="text-sm font-semibold text-ink">Other rooms</h2>
            <ul className="mt-3 space-y-1.5">
              {others.map((item) => (
                <li key={item.id}>
                  <SessionLink href={`/community/${item.slug}`} className="block truncate text-sm text-muted hover:text-ink">
                    {item.name}
                  </SessionLink>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
