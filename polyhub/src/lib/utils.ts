import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(value: string | Date | null | undefined, style: "short" | "long" = "short") {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: style === "long" ? "long" : "short",
    year: "numeric",
  }).format(date);
}

export function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function timeAgo(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return "just now";
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, secondsInUnit] of units) {
    if (Math.abs(seconds) >= secondsInUnit) {
      return formatter.format(-Math.round(seconds / secondsInUnit), unit);
    }
  }
  return formatter.format(-seconds, "second");
}

export function formatBytes(bytes: number | null | undefined) {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatCount(count: number | null | undefined) {
  const n = count ?? 0;
  return new Intl.NumberFormat("en-IN", { notation: n >= 10000 ? "compact" : "standard" }).format(n);
}

export function getInitials(name: string | null | undefined) {
  if (!name) return "PH";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "PH";
}

export function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Removes characters that are special inside PostgREST `or=` filters. */
export function sanitizeSearch(value: string) {
  return value.replace(/[,()*%_\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function publicFileUrl(bucket: string, path: string) {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
}

/** Maps Postgres/Supabase errors to safe, user-facing messages. */
export function friendlyError(error: { code?: string; message?: string } | null | undefined): string {
  if (!error) return "Something went wrong. Please try again.";
  const message = error.message ?? "";
  if (message.includes("rate_limit_exceeded")) return "You are doing that too often. Please wait a while and try again.";
  if (message.includes("account_suspended")) return "Your account is suspended. Contact an administrator.";
  if (message.includes("duplicate_submission")) return "You have already submitted this exact file.";
  if (message.includes("too_many_links")) return "Messages may contain at most two links.";
  if (message.includes("links_require_established_account")) return "New accounts cannot post links during their first day.";
  if (message.includes("duplicate_message")) return "You just sent that message.";
  if (message.includes("question_closed")) return "This question is closed for new answers.";
  if (message.includes("cannot_report_own_content")) return "You cannot report your own content.";
  if (message.includes("report_target_not_found")) return "That content no longer exists.";
  if (message.includes("deletion_request_already_pending")) return "You already have a pending deletion request.";
  if (message.includes("forbidden")) return "You do not have permission to do that.";
  if (error.code === "23505") return "That already exists.";
  if (error.code === "23514") return "Some details are invalid. Please check the form and try again.";
  if (error.code === "42501") return "You do not have permission to do that.";
  if (error.code === "23503") return "A related item was not found.";
  return "Something went wrong. Please try again.";
}

export function isUuid(value: string | undefined | null) {
  return !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Thumbnail image hosted by YouTube; used only as a poster image. */
export function youtubeThumbnail(videoId: string) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
