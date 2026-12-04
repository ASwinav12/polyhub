"use client";

import { SessionLink } from "@/components/session-link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Hash, MessageSquare, Search, Users } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { InteractiveCard, StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { createClient } from "@/lib/supabase/client";
import type { DiscussionGroup } from "@/lib/types";
import { cn, friendlyError } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";

const TYPE_LABEL: Record<string, string> = {
  general: "General",
  semester: "Semester",
  subject: "Subject",
};

export function CommunityBrowser({
  groups,
  joinedIds,
  isAuthenticated,
}: {
  groups: DiscussionGroup[];
  joinedIds: string[];
  isAuthenticated: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [type, setType] = useState<string>("all");
  const [joined, setJoined] = useState(() => new Set(joinedIds));
  const [busyId, setBusyId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups.filter((group) => {
      if (type === "joined" && !joined.has(group.id)) return false;
      if (type !== "all" && type !== "joined" && group.group_type !== type) return false;
      if (!q) return true;
      return (
        group.name.toLowerCase().includes(q) ||
        (group.description ?? "").toLowerCase().includes(q) ||
        (group.subject?.code ?? "").toLowerCase().includes(q)
      );
    });
  }, [groups, query, type, joined]);

  async function toggleMembership(group: DiscussionGroup) {
    if (!user) {
      router.push("/login?next=/community");
      return;
    }
    setBusyId(group.id);
    const supabase = createClient();
    const isJoined = joined.has(group.id);
    const { error } = isJoined
      ? await supabase.from("group_memberships").delete().eq("group_id", group.id)
      : await supabase.from("group_memberships").insert({ group_id: group.id, user_id: user.id });
    setBusyId(null);
    if (error) {
      toast({ title: "Could not update membership", description: friendlyError(error), variant: "error" });
      return;
    }
    setJoined((current) => {
      const next = new Set(current);
      if (isJoined) next.delete(group.id);
      else next.add(group.id);
      return next;
    });
    toast({
      title: isJoined ? `Left ${group.name}` : `Joined ${group.name}`,
      description: isJoined ? "You can rejoin any time." : "The room is now in your list.",
      variant: "success",
    });
  }

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search rooms by name, subject or code"
            className="pl-10"
            aria-label="Search discussion rooms"
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Room type">
          {[
            { value: "all", label: "All" },
            { value: "joined", label: "My rooms" },
            { value: "general", label: "General" },
            { value: "semester", label: "Semester" },
            { value: "subject", label: "Subject" },
          ].map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={type === tab.value}
              onClick={() => setType(tab.value)}
              className={cn(
                "rounded-xl border px-3 py-2 text-sm font-medium transition-colors",
                type === tab.value ? "border-brand bg-brand/10 text-brand" : "border-line text-muted hover:text-ink",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          className="mt-8"
          icon={<MessageSquare className="h-6 w-6" />}
          title="No rooms match your search"
          description="Try another keyword, or switch the filter back to All."
        />
      ) : (
        <StaggerGroup className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((group) => {
            const isJoined = joined.has(group.id);
            return (
              <StaggerItem key={group.id} className="h-full">
                <InteractiveCard className="flex h-full flex-col p-5">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant={group.group_type === "general" ? "brand" : "neutral"}>
                        {TYPE_LABEL[group.group_type] ?? group.group_type}
                      </Badge>
                      {group.semester && <Badge variant="mono">SEM {group.semester.number}</Badge>}
                      {group.subject && <Badge variant="mono">{group.subject.code}</Badge>}
                    </div>

                    <SessionLink href={`/community/${group.slug}`} className="mt-3 block">
                      <h2 className="flex items-center gap-1.5 text-base font-semibold text-ink hover:text-brand">
                        <Hash className="h-4 w-4 text-muted" />
                        {group.name}
                      </h2>
                    </SessionLink>
                    <p className="mt-1.5 line-clamp-2 flex-1 text-sm text-muted">
                      {group.description || "Discussion room for students."}
                    </p>

                    <div className="mt-5 flex items-center gap-2">
                      <SessionLink
                        href={`/community/${group.slug}`}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand px-3 text-sm font-medium text-brand-ink transition-all hover:brightness-110"
                      >
                        <Users className="h-4 w-4" />
                        Open room
                      </SessionLink>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyId === group.id}
                        onClick={() => void toggleMembership(group)}
                        aria-pressed={isJoined}
                      >
                        {isJoined && <Check className="h-3.5 w-3.5" />}
                        {isJoined ? "Joined" : "Join"}
                      </Button>
                    </div>
                </InteractiveCard>
              </StaggerItem>
            );
          })}
        </StaggerGroup>
      )}
    </div>
  );
}
