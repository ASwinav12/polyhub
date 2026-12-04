import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { DoubtThread } from "@/components/community/doubt-thread";
import { getCurrentUser } from "@/lib/auth";
import { getDoubt, listAnswers } from "@/lib/queries";
import { isUuid } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Not found" };
  const doubt = await getDoubt(id);
  return doubt ? { title: doubt.title } : { title: "Not found" };
}

export default async function DoubtDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/doubts/${id}`)}`);
  if (!isUuid(id)) notFound();

  const doubt = await getDoubt(id);
  if (!doubt) notFound();
  const answers = await listAnswers(doubt.id);

  return (
    <div className="container-page py-8 sm:py-10">
      <SessionLink href="/doubts" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> All doubts
      </SessionLink>
      <DoubtThread question={doubt} initialAnswers={answers} />
    </div>
  );
}
