import { cn } from "@/lib/utils";
import { siteConfig } from "@/lib/constants";

/** Original mark: three stacked "modules" on a rounded tile. */
export function Logo({ id = "ph", className, showText = true }: { id?: string; className?: string; showText?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--brand)" />
            <stop offset="1" stopColor="var(--brand-2)" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="8" fill={`url(#${id}-g)`} />
        <rect x="7" y="8" width="18" height="4" rx="2" fill="var(--brand-ink)" opacity="0.95" />
        <rect x="7" y="14" width="13" height="4" rx="2" fill="var(--brand-ink)" opacity="0.75" />
        <rect x="7" y="20" width="16" height="4" rx="2" fill="var(--brand-ink)" opacity="0.55" />
      </svg>
      {showText && <span className="font-display text-lg font-bold tracking-tight text-ink">{siteConfig.name}</span>}
    </span>
  );
}
