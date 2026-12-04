"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Flag } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import { REPORT_REASONS } from "@/lib/constants";
import { friendlyError } from "@/lib/utils";

export function ReportButton({
  targetType,
  targetId,
  label = "Report",
  ...buttonProps
}: {
  targetType: string;
  targetId: string;
  label?: string;
} & Omit<ButtonProps, "onClick" | "children">) {
  const { user } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>(REPORT_REASONS[0].value);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);

  function openDialog() {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    setOpen(true);
  }

  async function submit() {
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.from("reports").insert({
      reporter_id: user!.id,
      target_type: targetType as never,
      target_id: targetId,
      reason: reason as never,
      details: details.trim() || null,
    });
    setBusy(false);
    if (error) {
      toast({ title: "Could not send the report", description: friendlyError(error), variant: "error" });
      return;
    }
    toast({
      title: "Report sent",
      description: "Moderators will review it. Content with several reports is hidden automatically.",
      variant: "success",
    });
    setOpen(false);
    setDetails("");
  }

  return (
    <>
      <Button onClick={openDialog} {...buttonProps}>
        <Flag className="h-4 w-4" />
        {label}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Report content"
        description="Reports go to the moderation team. Your identity is not shared with the author."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} disabled={busy}>
              {busy && <Spinner />}
              Submit report
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Reason" htmlFor="report-reason">
            <Select id="report-reason" value={reason} onChange={(event) => setReason(event.target.value)}>
              {REPORT_REASONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Details (optional)" htmlFor="report-details" hint="Up to 2000 characters">
            <Textarea
              id="report-details"
              value={details}
              maxLength={2000}
              onChange={(event) => setDetails(event.target.value)}
              placeholder="Tell the moderators what is wrong with this content."
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}
