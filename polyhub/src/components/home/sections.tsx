"use client";

import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  EyeOff,
  FileSearch,
  Gauge,
  GraduationCap,
  Lock,
  ShieldCheck,
  UploadCloud,
  Users,
} from "lucide-react";
import { InteractiveCard, StaggerGroup, StaggerItem } from "@/components/motion/docker-motion";
import { cn } from "@/lib/utils";

const PILLARS = [
  {
    icon: BookOpen,
    title: "Learn",
    description: "Study materials, question papers and important questions organised by branch, semester and subject code.",
    href: "/materials",
    cta: "Open the library",
  },
  {
    icon: UploadCloud,
    title: "Share",
    description: "Upload your notes. The document is analysed automatically and stays private until an administrator verifies it.",
    href: "/contribute",
    cta: "Contribute",
  },
  {
    icon: Users,
    title: "Connect",
    description: "Moderated discussion rooms and a doubt forum where the best answer is marked by the student who asked.",
    href: "/community",
    cta: "Join the community",
  },
  {
    icon: GraduationCap,
    title: "Prepare",
    description: "Previous year papers, model papers, video lessons and official notifications with links to the source.",
    href: "/question-papers",
    cta: "Start preparing",
  },
];

export function Pillars() {
  return (
    <StaggerGroup columns={4} className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
      {PILLARS.map((pillar, index) => (
        <StaggerItem key={pillar.title} className="h-full">
          <InteractiveCard href={pillar.href} className="group flex h-full flex-col p-6 hover:border-brand/50">
            <div className="flex items-center justify-between">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand/10 text-brand transition-colors group-hover:bg-brand group-hover:text-brand-ink">
                <pillar.icon className="h-5 w-5" />
              </span>
              <span className="font-mono text-xs text-muted">0{index + 1}</span>
            </div>
            <h3 className="mt-5 font-display text-xl font-semibold text-ink">{pillar.title}</h3>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{pillar.description}</p>
            <span className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-brand">
              {pillar.cta}
              <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </span>
          </InteractiveCard>
        </StaggerItem>
      ))}
    </StaggerGroup>
  );
}

const STEPS = [
  {
    icon: Lock,
    title: "Upload privately",
    description: "Your PDF goes to a private folder that only you and the verification team can open.",
  },
  {
    icon: FileSearch,
    title: "Automatic analysis",
    description: "Text is extracted and matched against the subject catalogue. Duplicates are detected by file hash.",
  },
  {
    icon: ShieldCheck,
    title: "Admin verification",
    description: "A moderator checks the document, corrects the classification if needed and records the decision.",
  },
  {
    icon: CheckCircle2,
    title: "Published",
    description: "The material appears in the right subject and semester, with a verified badge and download counter.",
  },
];

export function VerificationSteps() {
  return (
    <StaggerGroup columns={4} className="relative mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
      {STEPS.map((step, index) => (
        <StaggerItem key={step.title} className="h-full">
          <div className="relative h-full rounded-2xl border border-line bg-surface p-6">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <step.icon className="h-5 w-5" />
              </span>
              <span className="font-mono text-xs text-muted">STEP {index + 1}</span>
            </div>
            <h3 className="mt-4 font-display text-lg font-semibold text-ink">{step.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{step.description}</p>
          </div>
        </StaggerItem>
      ))}
    </StaggerGroup>
  );
}

const PROMISES = [
  {
    icon: EyeOff,
    title: "Private by default",
    description: "No public email addresses or phone numbers, no private messaging, and pending uploads are never public.",
  },
  {
    icon: Gauge,
    title: "Light on data",
    description: "Server-rendered pages, lazy previews and small bundles so it works on older phones and slow connections.",
  },
  {
    icon: ShieldCheck,
    title: "Moderated, not censored",
    description: "Students can report anything. Several independent reports hide content until a moderator reviews it.",
  },
];

export function Promises() {
  return (
    <StaggerGroup className="mt-10 grid gap-5 lg:grid-cols-3">
      {PROMISES.map((promise) => (
        <StaggerItem key={promise.title} className="h-full">
          <div className={cn("h-full rounded-2xl border border-line bg-surface p-6")}>
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <promise.icon className="h-5 w-5" />
            </span>
            <h3 className="mt-4 font-display text-lg font-semibold text-ink">{promise.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{promise.description}</p>
          </div>
        </StaggerItem>
      ))}
    </StaggerGroup>
  );
}
