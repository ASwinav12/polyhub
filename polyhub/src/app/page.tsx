import Link from "next/link";
import { ArrowRight, Bell, FileQuestion, PlayCircle, Upload } from "lucide-react";
import { Hero } from "@/components/home/hero";
import { Pillars, Promises, VerificationSteps } from "@/components/home/sections";
import { SessionButton, SessionLink } from "@/components/session-link";
import {
  InteractiveCard,
  MotionButton,
  ParallaxAccent,
  ScrollReveal,
  SectionHeading,
  StaggerGroup,
  StaggerItem,
} from "@/components/motion/docker-motion";
import { ResourceCard } from "@/components/resources/resource-card";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { getBookmarkSets } from "@/lib/auth";
import { NOTIFICATION_CATEGORY_LABELS } from "@/lib/constants";
import { getHomeData } from "@/lib/queries";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [data, bookmarks] = await Promise.all([getHomeData(), getBookmarkSets()]);

  return (
    <>
      <Hero counts={data.counts} />

      <section className="container-page py-20 sm:py-24">
        <SectionHeading
          eyebrow="Four pillars"
          title="One place for the whole semester"
          description="Learn from what other students have shared, give back, ask questions and walk into the exam hall prepared."
        />
        <Pillars />
      </section>

      <section className="border-y border-line bg-bg-2 py-20 sm:py-24">
        <div className="container-page">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <SectionHeading
              eyebrow="Latest"
              title="Recently verified materials"
              description="Everything here has been checked by an administrator and placed in the correct subject."
            />
            <MotionButton
              href={data.materials.length > 0 || data.counts.papers === 0 ? "/materials" : "/question-papers"}
              variant="secondary"
            >
              {data.materials.length > 0 || data.counts.papers === 0 ? "View all" : "Browse papers"}
              <ArrowRight className="h-4 w-4" />
            </MotionButton>
          </div>

          {data.materials.length === 0 ? (
            <EmptyState
              className="mt-10 bg-surface"
              icon={<Upload className="h-6 w-6" />}
              title="No study materials published yet"
              description={
                data.counts.papers > 0
                  ? `${data.counts.papers.toLocaleString()} verified question papers are already available. Browse them now, or contribute notes to fill this section.`
                  : "Contribute notes or a previous year paper to help build the library. Published papers appear in the Question Papers section."
              }
              action={
                <div className="flex flex-wrap justify-center gap-3">
                  {data.counts.papers > 0 && (
                    <SessionButton href="/question-papers">Browse question papers</SessionButton>
                  )}
                  <SessionButton href="/contribute" variant={data.counts.papers > 0 ? "secondary" : undefined}>
                    Contribute material
                  </SessionButton>
                </div>
              }
            />
          ) : (
            <StaggerGroup className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {data.materials.map((material) => (
                <StaggerItem key={material.id} className="h-full">
                  <ResourceCard kind="material" resource={material} bookmarked={bookmarks.material.has(material.id)} />
                </StaggerItem>
              ))}
            </StaggerGroup>
          )}
        </div>
      </section>

      <section className="container-page py-20 sm:py-24">
        <div className="grid gap-12 lg:grid-cols-2">
          <div>
            <SectionHeading
              eyebrow="Prepare"
              title="Previous year papers"
              description="Practise with the papers students have submitted and administrators have verified."
            />
            <div className="mt-8">
              {data.papers.length === 0 ? (
                <Card className="p-6 text-sm text-muted">
                  No question papers yet.{" "}
                  <SessionLink href="/contribute" className="font-medium text-brand hover:underline">
                    Submit one
                  </SessionLink>{" "}
                  to get started.
                </Card>
              ) : (
                <StaggerGroup columns={1} className="space-y-3">
                  {data.papers.map((paper) => (
                    <StaggerItem key={paper.id}>
                      <InteractiveCard
                        href={`/question-papers/${paper.id}`}
                        className="group flex items-center gap-4 p-4 hover:border-brand/50"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                          <FileQuestion className="h-5 w-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">{paper.title}</span>
                          <span className="mt-0.5 block truncate text-xs text-muted">
                            {paper.exam_session}
                            {paper.subject ? ` · ${paper.subject.code} ${paper.subject.name}` : ""}
                          </span>
                        </span>
                        <ArrowRight className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
                      </InteractiveCard>
                    </StaggerItem>
                  ))}
                </StaggerGroup>
              )}
              <Link href="/question-papers" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand">
                All question papers <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          <div>
            <SectionHeading
              eyebrow="Watch"
              title="Video learning hub"
              description="Hand-picked YouTube lessons, organised by subject and semester. Nothing is downloaded or re-hosted."
            />
            <div className="mt-8">
              {data.videos.length === 0 ? (
                <Card className="p-6 text-sm text-muted">
                  No videos yet.{" "}
                  <Link href="/videos" className="font-medium text-brand hover:underline">
                    Submit a helpful YouTube lesson
                  </Link>
                  .
                </Card>
              ) : (
                <StaggerGroup columns={1} className="space-y-3">
                  {data.videos.map((video) => (
                    <StaggerItem key={video.id}>
                      <InteractiveCard href={`/videos/${video.id}`} className="group flex items-center gap-4 p-4 hover:border-brand/50">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                          <PlayCircle className="h-5 w-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">{video.title}</span>
                          <span className="mt-0.5 block truncate text-xs text-muted">
                            {video.subject ? `${video.subject.code} ${video.subject.name}` : "General"}
                            {video.semester ? ` · Semester ${video.semester.number}` : ""}
                          </span>
                        </span>
                        <ArrowRight className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
                      </InteractiveCard>
                    </StaggerItem>
                  ))}
                </StaggerGroup>
              )}
              <Link href="/videos" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand">
                Open the video hub <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y border-line bg-bg-2 py-20 sm:py-24">
        <div className="container-page">
          <SectionHeading
            eyebrow="How it works"
            title="Every upload is checked before it is public"
            description="Automatic classification suggests where a document belongs. It never publishes on its own."
          />
          <VerificationSteps />
          <ScrollReveal className="mt-10" delay={0.1}>
            <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-line bg-surface p-6 sm:flex-row sm:items-center">
              <p className="text-sm text-muted">
                Have notes that helped you? They could help the next batch.
              </p>
              <SessionButton href="/contribute">
                <Upload className="h-4 w-4" />
                Upload material
              </SessionButton>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {data.notifications.length > 0 && (
        <section className="container-page pt-20 sm:pt-24">
          <SectionHeading
            eyebrow="Official updates"
            title="University notifications"
            description="Verified announcements with a link to the original source."
          />
          <StaggerGroup className="mt-8 grid gap-4 lg:grid-cols-3">
            {data.notifications.map((notification) => (
              <StaggerItem key={notification.id} className="h-full">
                <InteractiveCard href={`/notifications/${notification.id}`} className="h-full p-5 hover:border-brand/50">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={notification.is_official ? "success" : "warning"}>
                      {notification.external_id
                        ? "Official · SBTE live"
                        : notification.is_official
                          ? "Official · verified"
                          : "Community"}
                    </Badge>
                    <Badge variant="neutral">{NOTIFICATION_CATEGORY_LABELS[notification.category]}</Badge>
                  </div>
                  <h3 className="mt-3 line-clamp-2 text-base font-semibold text-ink">{notification.title}</h3>
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
                    <Bell className="h-3.5 w-3.5" />
                    {formatDate(notification.published_on ?? notification.created_at)}
                  </p>
                </InteractiveCard>
              </StaggerItem>
            ))}
          </StaggerGroup>
        </section>
      )}

      <section className="container-page py-20 sm:py-24">
        <SectionHeading
          eyebrow="Built responsibly"
          title="A platform students can trust"
          description="Privacy, speed and moderation are treated as features, not afterthoughts."
        />
        <Promises />
      </section>

      <section className="border-t border-line bg-bg-2">
        <div className="container-page py-16 sm:py-20">
          <ScrollReveal className="relative overflow-hidden rounded-3xl border border-line bg-surface p-8 sm:p-12">
            <ParallaxAccent
              distance={32}
              className="absolute -top-24 -right-24 h-72 w-72 rounded-full blur-3xl"
              style={{ background: "var(--glow)" }}
            />
            <div className="relative max-w-2xl">
              <h2 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                Start with one upload.
              </h2>
              <p className="mt-3 text-base leading-relaxed text-muted">
                Create a free account, share a PDF that helped you, and join the discussion rooms for your semester.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <SessionButton href="/register" size="lg">
                  Create free account
                </SessionButton>
                <MotionButton href="/materials" variant="secondary" size="lg">
                  Browse first
                </MotionButton>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>
    </>
  );
}
