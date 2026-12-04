import { cache } from "react";
import { createServerSupabase } from "@/lib/supabase/server";
import type { AppRole, Profile } from "@/lib/types";

/** Verified session user for the current request (deduplicated per render). */
export const getCurrentUser = cache(async () => {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

export const getCurrentProfile = cache(async (): Promise<{ user: Awaited<ReturnType<typeof getCurrentUser>>; profile: Profile | null; role: AppRole }> => {
  const user = await getCurrentUser();
  if (!user) return { user: null, profile: null, role: "student" };
  const supabase = await createServerSupabase();
  const [profileResult, roleResult] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle(),
  ]);
  return { user, profile: profileResult.data, role: roleResult.data?.role ?? "student" };
});

/** Ids the signed-in user has bookmarked, grouped by resource kind. */
export const getBookmarkSets = cache(async () => {
  const sets = {
    material: new Set<string>(),
    paper: new Set<string>(),
    important_question: new Set<string>(),
    video: new Set<string>(),
  };
  const user = await getCurrentUser();
  if (!user) return sets;
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from("bookmarks")
    .select("material_id, paper_id, important_question_id, video_id")
    .eq("user_id", user.id);
  for (const row of data ?? []) {
    if (row.material_id) sets.material.add(row.material_id);
    if (row.paper_id) sets.paper.add(row.paper_id);
    if (row.important_question_id) sets.important_question.add(row.important_question_id);
    if (row.video_id) sets.video.add(row.video_id);
  }
  return sets;
});
