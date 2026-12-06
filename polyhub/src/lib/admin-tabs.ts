/**
 * Server-safe admin tab identifiers and guard.
 *
 * IMPORTANT: Server Components (e.g. `src/app/admin/page.tsx`) must import
 * `isAdminTab` from here — NOT from `admin-console.tsx`. Every value export of
 * a `"use client"` module becomes a client reference on the server, so calling
 * a helper imported from `"use client"` throws at request time and renders the
 * global error boundary.
 */
export const ADMIN_TAB_IDS = [
  "overview",
  "verification",
  "content",
  "videos",
  "notifications",
  "ingestion",
  "reports",
  "community",
  "users",
  "subjects",
  "logs",
] as const;

export type AdminTab = (typeof ADMIN_TAB_IDS)[number];

export function isAdminTab(value: string | undefined): value is AdminTab {
  return ADMIN_TAB_IDS.some((id) => id === value);
}
