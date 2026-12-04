/**
 * Routes whose access depends on the session.
 *
 * The proxy redirects these routes, and the client uses the same rules to
 * avoid fetching them as React Server Component payloads when the redirect
 * applies (see `SessionLink`).
 */

/** Pages that require a signed-in user. */
export const PROTECTED_PREFIXES = ["/dashboard", "/community", "/doubts", "/contribute", "/admin"];

/** Pages that signed-in users are redirected away from. */
export const AUTH_PAGES = ["/login", "/register"];

export function isProtectedPath(path: string) {
  return PROTECTED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export function isAuthPage(path: string) {
  return AUTH_PAGES.includes(path);
}
