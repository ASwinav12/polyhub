import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ResourceDetail } from "@/components/resources/resource-detail";
import { getBookmarkSets } from "@/lib/auth";
import { getRelatedResources, getResource } from "@/lib/queries";
import { isUuid } from "@/lib/utils";

const TYPE = "important_question" as const;

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Not found" };
  const resource = await getResource(TYPE, id);
  return resource
    ? { title: resource.title, description: resource.description ?? "Important Questions" }
    : { title: "Not found" };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const resource = await getResource(TYPE, id);
  if (!resource || !resource.is_published) notFound();
  const [related, bookmarks] = await Promise.all([
    getRelatedResources(TYPE, resource.subject_id, resource.id),
    getBookmarkSets(),
  ]);
  return <ResourceDetail kind={TYPE} resource={resource} related={related} bookmarked={bookmarks.important_question.has(resource.id)} />;
}
