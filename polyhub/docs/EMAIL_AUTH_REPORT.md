# PolyHub email authentication — production incident & verification report

_Audited live against project `klmoxtuzxleyzudbvczt` on 2026-12-06 (read-only DB/auth inspection + Gmail delivery check, including Spam/Trash). Earlier sections of this file described Dec 4 pre-SMTP state and have been replaced with verified production facts._

## Verified production state (2026-12-06)

- **Supabase services:** Auth (GoTrue v2.199.0), PostgREST, Storage and Postgres all `ACTIVE_HEALTHY`.
- **Site URL:** `https://polyhub-beta.vercel.app` (production — **not** localhost).
- **Email confirmation:** enabled (`mailer_autoconfirm = false`). Unverified sign-ins are blocked.
- **Secure email change:** enabled (`mailer_secure_email_change_enabled = true`).
- **Email templates:** custom `token_hash` templates ARE active for signup, recovery and email change — **but all three begin with a stray literal `html\n` line** pasted from the Markdown code-fence label. Invite/magic-link templates were still Supabase defaults (invite now has a PolyHub template in `supabase/email-templates/invite-user.html`).
- **Password policy mismatch:** Supabase `password_min_length = 6`, while all PolyHub forms enforce ≥ 8 characters (`scripts/configure-auth.mjs` now sets 8).
- **Super Admin account (`34754892-497b-4c07-829e-147365cc2645`, `aswinav277@gmail.com`):**
  - `email_confirmed_at` set, valid `$2a$` 60-char bcrypt hash, `email` identity present and matching.
  - Not banned (`banned_until = null`), profile not suspended.
  - `public.user_roles.role = 'super_admin'`; `public.is_admin()` accepts `('moderator', 'super_admin')`, and both `proxy.ts` and `admin/page.tsx` check `rpc('is_admin')`.
  - **`last_sign_in_at = 2026-12-04T09:49:18Z`** — no successful password sign-in since Dec 4.
  - Separate **student** account exists at `aswinav2777@gmail.com` (extra `7`) — check autofill carefully.

## Root causes identified

1. **All transactional emails failing since Dec 4 15:15 UTC — unverified Resend sender.**
   - SMTP is set to `smtp.resend.com:465` (`resend` user), **Sender email = `aswinav277@gmail.com`**.
   - Resend rejects `@gmail.com` senders because `gmail.com` cannot be domain-verified. GoTrue aborts and rolls back the send, returning HTTP 500 (`unexpected_failure` / `Error sending ... email`).
   - **Evidence:** `auth.users.recovery_sent_at` for the admin is frozen at `2026-12-04T07:49:38Z`; no `confirmation_sent_at` / `recovery_sent_at` / `email_change_sent_at` has advanced anywhere since Dec 4 11:46 UTC. Gmail (Inbox + Spam + Trash) shows every PolyHub email arrived from `Supabase Auth <noreply@mail.app.supabase.io>` up to Dec 4 11:37 UTC; the Resend API key was created Dec 4 15:15 UTC; **zero** PolyHub emails have been delivered since.
2. **Admin lockout = wrong/rejected credentials + dead self-service recovery.**
   - The account and role are healthy; `signInWithPassword` has not succeeded since Dec 4 (`last_sign_in_at` never advanced). Because Forgot Password depends on the broken Resend sender (#1), the password cannot be reset by email either.
   - Two nearly identical emails (`aswinav277@gmail.com` super_admin vs `aswinav2777@gmail.com` student) make autofill mix-ups likely.
3. **Client/session UX bugs fixed in code:**
   - `document.cookie` type-check treated cookie-blocked sandboxed iframes as writable → session dropped → immediate bounce back to `/login`. Replaced with a real write/read/delete cookie probe plus an explicit "Open in a new tab" notice on `/login`.
   - Login masked rate limits (429), network blocks and server 500s as "Incorrect email or password". Recovery/resend/signup/email-change masked SMTP 500s as generic "try again later". All now use `describeAuthError()` (`src/lib/auth-errors.ts`).
   - `router.push(next)` without refreshing RSC state could keep the signed-out navbar/cache; now `router.replace(next)` + `router.refresh()`.
   - Invited users landed on `/dashboard` with no password set; invites now route to `/set-password`.
4. **Template & tooling defects:**
   - Stray `html\n` prefix in all three live custom templates.
   - `scripts/configure-auth.mjs` previously overwrote `uri_allow_list` (erasing preview origins) and could only change SMTP with a full password re-entry. It now merges existing redirect URLs, strips stray fence/`html` lines, enforces min password 8, blocks free-mail senders on Resend, and adds `--smtp-sender` (updates sender without touching the stored SMTP password).
5. **"Email notifications" were never built.** PolyHub writes **in-app** notifications only (`public.user_notifications`, shown in Dashboard). There are 0 Edge Functions, no `pg_net`/DB webhooks, and no notification-to-email worker. Only Supabase Auth transactional emails (confirm, reset, email change, invite) send email.

## Required Supabase Dashboard steps (owner action)

These fields are not writable through the available connector tools, and SMTP passwords are never extracted or handled in chat:

1. **Authentication → Emails → SMTP Settings → Sender email:**
   - **Immediate owner-only recovery:** set Sender email to **`onboarding@resend.dev`** (delivers **only** to `aswinav277@gmail.com` and `+aliases`).
   - **Before real students sign up:** verify your own domain in **Resend → Domains** (SPF/DKIM/DMARC) and set Sender email to e.g. **`noreply@your-domain.com`**.
   - Keep Host `smtp.resend.com`, Port `465`, Username `resend`, and the existing Resend API key password (re-paste only if the dashboard requires it to save). Keep click/open link tracking **off**.
2. **Authentication → Email Templates:** re-save **Confirm signup**, **Reset password**, and **Change email address** from `supabase/email-templates/*.html` **without** the leading `html` line (and optionally **Invite user** from `invite-user.html`).
3. **Authentication → Password:** set minimum length to **8** (optional; matches the app forms).

CLI alternative (from your own machine with outbound access to `api.supabase.com`):
```bash
SUPABASE_ACCESS_TOKEN=sbp_... SUPABASE_PROJECT_REF=klmoxtuzxleyzudbvczt \
SITE_URL=https://polyhub-beta.vercel.app SMTP_ADMIN_EMAIL=onboarding@resend.dev SMTP_SENDER_NAME=PolyHub \
node scripts/configure-auth.mjs --smtp-sender
```

## Safe Super Admin recovery (no deletion, roles preserved)

- **Preferred (after step 1 above):** open `https://polyhub-beta.vercel.app/forgot-password` in a normal browser tab, enter **`aswinav277@gmail.com`** (two 7s), open the reset link, set a new password, sign in.
- **Emergency break-glass (owner-authorized only):** set a temporary bcrypt password directly on the existing row in Supabase SQL Editor (preserves user ID, confirmation, identities, profile and `super_admin` role; invalidates nothing else):
  ```sql
  update auth.users
     set encrypted_password = crypt('REPLACE_WITH_A_STRONG_TEMP_PASSWORD', gen_salt('bf')),
         updated_at = now()
   where id = '34754892-497b-4c07-829e-147365cc2645';
  ```
  Then sign in at `/login` and change the password in **Dashboard → Settings**.

## Verification performed after fixes

- TypeScript, ESLint, unit tests (`describeAuthError` + ingestion/SBTE suites), and production build run in CI/branch gates.
- Full live email delivery (signup, resend, recovery, both secure email-change links) **cannot** pass until the SMTP sender address in #1 is corrected in the Dashboard; verify by checking that `auth.users.recovery_sent_at` / `confirmation_sent_at` advances and the message arrives from `PolyHub <onboarding@resend.dev>` (or your verified domain).
