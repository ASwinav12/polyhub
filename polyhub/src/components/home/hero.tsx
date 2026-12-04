"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, BookOpen, GraduationCap, Search, ShieldCheck, UploadCloud, Users } from "lucide-react";
import { InteractiveCard, MotionButton, ParallaxAccent, mountSlide } from "@/components/motion/docker-motion";
import { SessionButton } from "@/components/session-link";
import { formatCount } from "@/lib/utils";

function ModuleStack({ subjects, rooms }: { subjects: number; rooms: number }) {
  const modules = [
    { icon: BookOpen, label: "Learn", detail: `${subjects} subjects indexed by code` },
    { icon: UploadCloud, label: "Share", detail: "Uploads stay private until verified" },
    { icon: Users, label: "Connect", detail: `${rooms} moderated discussion rooms` },
    { icon: GraduationCap, label: "Prepare", detail: "Papers, important questions, alerts" },
  ];

  return (
    <div className="relative mx-auto w-full max-w-md">
      <div
        className="pointer-events-none absolute -inset-6 rounded-3xl bg-gradient-to-tr from-brand/25 via-brand-2/10 to-transparent blur-2xl"
        aria-hidden="true"
      />
      <div className="relative space-y-3">
        {modules.map((module, index) => (
          // Entrance moves the transform only, so the stack is readable before hydration.
          <motion.div key={module.label} {...mountSlide({ delay: 0.12 + index * 0.07, y: 18 })}>
            <InteractiveCard lift={3} className="flex items-center gap-4 bg-surface/90 p-4 shadow-lg backdrop-blur">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-brand-2 text-brand-ink">
                <module.icon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-display text-base font-semibold text-ink">{module.label}</p>
                <p className="truncate text-xs text-muted">{module.detail}</p>
              </div>
              <span className="font-mono text-xs text-muted">0{index + 1}</span>
            </InteractiveCard>
          </motion.div>
        ))}

        <motion.div
          {...mountSlide({ delay: 0.42, y: 14 })}
          className="rounded-2xl border border-line bg-bg-2 p-4 font-mono text-xs leading-relaxed text-muted"
          aria-label="Example of automatic document analysis"
        >
          <p className="text-ink">$ analyze notes.pdf</p>
          <p>
            <span className="text-success">✓</span> text extracted · 12 pages
          </p>
          <p>
            <span className="text-success">✓</span> subject detected · 3132 Programming in C
          </p>
          <p>
            <span className="text-warning">●</span> awaiting admin verification
          </p>
        </motion.div>
      </div>
    </div>
  );
}

export function Hero({
  counts,
}: {
  counts: { subjects: number; branches: number; rooms: number; materials: number; papers: number; importantQuestions: number };
}) {
  const router = useRouter();
  const sectionRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const resources = counts.materials + counts.papers + counts.importantQuestions;

  const stats = [
    { label: "Subjects indexed", value: formatCount(counts.subjects) },
    { label: "Programmes", value: formatCount(counts.branches) },
    { label: "Verified resources", value: formatCount(resources) },
    { label: "Discussion rooms", value: formatCount(counts.rooms) },
  ];

  return (
    <section ref={sectionRef} className="relative overflow-hidden border-b border-line">
      <div className="grid-bg absolute inset-0" aria-hidden="true" />
      {/* Decorative glow: the wrapper positions it, the accent drifts it against the scroll. */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[900px] -translate-x-1/2" aria-hidden="true">
        <ParallaxAccent
          target={sectionRef}
          offset={["start start", "end start"]}
          distance={48}
          className="h-full w-full rounded-full blur-[120px]"
          style={{ background: "var(--glow)" }}
        />
      </div>

      <div className="container-page relative grid items-center gap-12 py-16 sm:py-20 lg:grid-cols-12 lg:gap-10 lg:py-28">
        <div className="lg:col-span-7">
          {/* Everything in this column stays at opacity 1 from the first paint; only the transform settles. */}
          <motion.div
            {...mountSlide({ y: 10 })}
            className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-3 py-1.5 text-xs text-muted backdrop-blur"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-brand" />
            <span>Kerala Polytechnic · Revision 2021 curriculum</span>
          </motion.div>

          <motion.h1
            {...mountSlide({ delay: 0.05, y: 14 })}
            className="mt-5 text-4xl leading-[1.06] font-bold tracking-tight text-ink sm:text-5xl lg:text-6xl"
          >
            Every subject, <span className="gradient-text">organised</span> and verified.
          </motion.h1>

          <motion.p {...mountSlide({ delay: 0.1, y: 14 })} className="mt-5 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
            Study materials, previous year papers, important questions, video lessons and a moderated doubt forum,
            sorted by branch, semester and subject code. Built by students, checked by administrators.
          </motion.p>

          <motion.form
            {...mountSlide({ delay: 0.15, y: 14 })}
            onSubmit={(event) => {
              event.preventDefault();
              router.push(query.trim() ? `/materials?q=${encodeURIComponent(query.trim())}` : "/materials");
            }}
            className="mt-7 flex max-w-xl flex-col gap-2.5 sm:flex-row"
            role="search"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search notes, papers or a subject code…"
                aria-label="Search study materials"
                className="field h-12 pl-10"
              />
            </div>
            <MotionButton type="submit" size="lg">
              Search
              <ArrowRight className="h-4 w-4" />
            </MotionButton>
          </motion.form>

          <motion.div {...mountSlide({ delay: 0.2, y: 10 })} className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted">
            <span>Try:</span>
            {["Mathematics I", "3132", "Question paper"].map((term) => (
              <Link
                key={term}
                href={`/materials?q=${encodeURIComponent(term)}`}
                className="rounded-full border border-line px-2.5 py-1 transition-colors hover:border-line-strong hover:text-ink"
              >
                {term}
              </Link>
            ))}
          </motion.div>

          <motion.div {...mountSlide({ delay: 0.25, y: 10 })} className="mt-8 flex flex-wrap gap-3">
            <MotionButton href="/materials" variant="secondary" size="lg">
              Browse library
            </MotionButton>
            <SessionButton href="/contribute" variant="ghost" size="lg">
              Contribute material
            </SessionButton>
          </motion.div>

          {/* Key numbers are never animated: they are readable before any script runs. */}
          <dl className="mt-10 grid grid-cols-2 gap-4 border-t border-line pt-7 sm:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.label}>
                <dt className="text-xs text-muted">{stat.label}</dt>
                <dd className="mt-1 font-display text-2xl font-bold text-ink">{stat.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="lg:col-span-5">
          <div className="animate-float-slow">
            <ModuleStack subjects={counts.subjects} rooms={counts.rooms} />
          </div>
        </div>
      </div>
    </section>
  );
}
