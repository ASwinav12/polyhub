import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "Privacy" };

const SECTIONS = [
  {
    title: "What we collect",
    body: [
      "Account details: your email address (used only to sign in), a username, a display name, and optionally your course, branch and semester.",
      "Content you submit: uploaded PDFs, their extracted text, titles and descriptions, chat messages, doubts, answers, bookmarks and download history.",
      "Basic, aggregated page-view counts per route. These contain no personal identifiers and no cookies for tracking.",
    ],
  },
  {
    title: "What other students can see",
    body: [
      "Your username and display name next to the content you post.",
      "Never your email address or phone number. There is no private messaging on this platform.",
      "Discussion rooms show only how many members are online, not who they are.",
    ],
  },
  {
    title: "Files you upload",
    body: [
      "Pending uploads are stored in a private folder that only you and the verification team can open.",
      "After a moderator approves a submission, the document is published in the library. If you unticked “show my display name”, it is published as Anonymous.",
      "You can delete a pending submission at any time from your dashboard.",
    ],
  },
  {
    title: "Third parties",
    body: [
      "The site is hosted and its database is provided by Supabase and Vercel. They process data on our behalf.",
      "Videos are embedded from YouTube. When you press play, YouTube receives the request and may process it under its own privacy policy. PolyHub does not download or store video files.",
    ],
  },
  {
    title: "Moderation and safety",
    body: [
      "Moderators can review reported content, hide or delete it, and suspend accounts that break the rules. Every moderation decision is logged.",
      "Content that receives several independent reports is hidden automatically until a moderator reviews it.",
    ],
  },
  {
    title: "Deleting your data",
    body: [
      "You can request deletion of your account and personal data from Dashboard → Settings. An administrator processes the request.",
      "Published materials remain in the library without your name so that other students are not affected.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <div className="container-page max-w-3xl py-10 sm:py-14">
      <PageHeader eyebrow="Trust" title="Privacy" description="A plain-language summary of how PolyHub handles your data." />
      <div className="mt-8 space-y-5">
        {SECTIONS.map((section) => (
          <Card key={section.title} className="p-6">
            <h2 className="text-lg font-semibold text-ink">{section.title}</h2>
            <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-muted">
              {section.body.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Card>
        ))}
        <p className="text-xs text-muted">Last updated: December 2026.</p>
      </div>
    </div>
  );
}
