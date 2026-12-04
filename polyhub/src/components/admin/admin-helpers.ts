"use client";

import { useMemo } from "react";
import type { PostgrestError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/ui/toast";
import { friendlyError } from "@/lib/utils";

/** Runs an administrator action and reports the outcome through a toast. */
export function useAdminAction() {
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);

  return async function run(
    label: string,
    action: (supabase: ReturnType<typeof createClient>) => PromiseLike<{ error: PostgrestError | null }>,
    onDone?: () => void,
  ) {
    const { error } = await action(supabase);
    if (error) {
      toast({ title: `${label} failed`, description: friendlyError(error), variant: "error" });
      return false;
    }
    toast({ title: label, variant: "success" });
    onDone?.();
    return true;
  };
}

export const RESOURCE_KIND_LABEL: Record<string, string> = {
  material: "Study material",
  paper: "Question paper",
  important_question: "Important questions",
  video: "Video",
  notification: "Notification",
  chat_message: "Chat message",
  doubt_question: "Doubt question",
  doubt_answer: "Doubt answer",
  user: "User",
};

export const RESOURCE_PATH: Record<string, string> = {
  material: "/materials",
  paper: "/question-papers",
  important_question: "/important-questions",
  video: "/videos",
  notification: "/notifications",
};
