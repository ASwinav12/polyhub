import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Terms" };

const SECTIONS = [
  {
    title: "Use of the platform",
    body: "PolyHub is a free student learning and community platform. You may browse, download and share materials for personal study. There are no paid features, advertisements or subscriptions.",
  },
  {
    title: "What you upload",
    body: "Only upload material you are allowed to share: your own notes, teacher-provided material, and question papers you may lawfully distribute. Do not upload copyrighted textbooks, paid course content, or anything that contains personal data about other people.",
  },
  {
    title: "Community rules",
    body: "Be respectful. No harassment, hate speech, spam, advertising or misleading information. Do not post links to pirated content. New accounts cannot post links during their first day, and messages are rate-limited.",
  },
  {
    title: "Moderation",
    body: "Moderators may edit classification details, hide or delete content, request corrections, and suspend accounts that break these rules. Several independent reports hide content automatically until a moderator reviews it.",
  },
  {
    title: "Accuracy",
    body: "Materials are contributed by students. PolyHub does not guarantee that they are complete or error-free. University notifications are published by administrators with a link to the original source; always confirm important dates on the official website.",
  },
  {
    title: "Videos",
    body: "The Video Learning Hub embeds YouTube videos. PolyHub does not download, store or re-host any video. Videos remain the property of their creators.",
  },
];

export default function TermsPage() {
  return (
    <div className="container-page max-w-3xl py-10 sm:py-14">
      <PageHeader eyebrow="Trust" title="Terms of use" description="Short rules that keep the platform useful for everyone." />
      <div className="mt-8 space-y-5">
        {SECTIONS.map((section) => (
          <Card key={section.title} className="p-6">
            <h2 className="text-lg font-semibold text-ink">{section.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{section.body}</p>
          </Card>
        ))}
        <p className="text-xs text-muted">Last updated: December 2026.</p>
      </div>
    </div>
  );
}
