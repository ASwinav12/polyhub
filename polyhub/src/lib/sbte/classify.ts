import type { NotificationCategory } from "@/lib/sbte/shared";

export const DB_TITLE_MAX_LENGTH = 240;

/**
 * Shortens a title to fit `university_notifications.title` (5..240 chars) on a
 * word boundary. The caller keeps the full title in `body` so nothing is lost.
 */
export function fitTitleForDb(title: string, maxLength = DB_TITLE_MAX_LENGTH): string {
  const clean = title.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  const slice = clean.slice(0, maxLength - 1);
  const lastSpace = slice.lastIndexOf(" ");
  // Only cut back to a space when it does not discard a large chunk of text.
  const base = lastSpace >= maxLength * 0.7 ? slice.slice(0, lastSpace) : slice;
  return `${base.replace(/[\s,;:–—-]+$/, "")}…`.slice(0, maxLength);
}

/**
 * Maps an SBTE announcement title onto the existing `notification_category` enum.
 * Order matters: a "Time Table ... Supplementary" circular is primarily a
 * timetable, while a circular covering both Regular and Supplementary exams is
 * an exam notification rather than a supplementary-only one.
 */
export function categorizeNotification(title: string): NotificationCategory {
  const text = title.toLowerCase();

  if (
    /\b(results?|re-?valuation|scrutiny|mark\s*(list|sheet)|grade\s*card|provisional\s+certificate)\b/.test(text) &&
    !/\b(time\s*table|timetable|registration|notification\s+published)\b/.test(text)
  ) {
    return "results";
  }
  if (/\b(time\s*table|timetable|date\s*sheet|exam\s+schedule|examination\s+schedule)\b/.test(text)) {
    return "timetable";
  }
  if (
    /\b(registration|last\s+date|deadline|extend(?:ed|sion)?|fee\s+payment|without\s+fine|with\s+fine|enrol(?:l)?ment)\b/.test(
      text,
    )
  ) {
    return "registration_deadline";
  }
  if (/\b(supplementary|mercy\s+chance|improvement)\b/.test(text) && !/\bregular\b/.test(text)) {
    return "supplementary";
  }
  if (
    /\b(exam(?:ination)?s?|hall\s*ticket|admit\s*card|postpon(?:e|ed|ement)|reschedul(?:e|ed)|mercy\s+chance)\b/.test(text)
  ) {
    return "exam_notification";
  }
  if (
    /\b(circular|corrigendum|addendum|guidelines?|syllabus|curriculum|academic|order|transfer|affiliation|let\b|lateral\s+entry|internship)\b/.test(
      text,
    ) ||
    /സ\.?ഉ\.|ഉത്തരവ്|സർക്കുലർ/.test(text)
  ) {
    return "circular";
  }
  return "other";
}
