# PolyHub email authentication — implementation report

## Status: configuration and live email testing still required

Email confirmation is enabled in the Supabase project. PolyHub has an `/auth/confirm` handler for token-hash links and a reset-password page. Registration, confirmation resend, password-reset requests and email-change requests use an email-flow client intended for the provided token-hash templates. Secure email change remains enabled.

**The dashboard still has Supabase's default `{{ .ConfirmationURL }}` templates, and SMTP is not configured.** The default links are not compatible with this integration's implicit email flow: their session tokens arrive in a URL fragment, which the server confirmation handler cannot read. Apply all three templates in `docs/EMAIL_TEMPLATES.md` before relying on these flows. The Site URL is currently `http://localhost:3000`; choose an HTTPS production origin and update it before launch.

## Dashboard actions

1. In Authentication → Email Templates, paste the three subjects and bodies from `docs/EMAIL_TEMPLATES.md` (also in `supabase/email-templates/`).
2. Keep email confirmation and secure email change enabled. Set minimum password length to 8 and set an appropriate email sending rate limit for the provider. The current project values are 6 and 2 per hour, respectively.
3. Configure Resend SMTP: host `smtp.resend.com`, port `465`, username `resend`, password your Resend API key, sender name `PolyHub`, and a sender address on a Resend-verified domain. Keep the API key private; do not put it in the frontend or chat. Disable email link tracking.
4. When the production domain is known, change the Site URL to that HTTPS origin and add the production confirmation redirect URL to the allowlist, retaining localhost only if needed for development.
5. Test new signups, resend confirmation, password reset, and both secure email-change links using actual delivered emails. Verify the sender, delivery, expiry, and one-time reuse behavior.

## Verification performed

- Live signup: unconfirmed sign-in blocked; a delivered default-mailer signup email contained a token hash. Supplying that hash directly to `/auth/confirm` in a fresh browser confirmed the account and created a session. This did **not** validate clicking the default email link.
- Password sign-in, refresh persistence, protected-route access, sign-out and wrong-password rejection passed browser checks.
- Recovery: a synthetic token inserted directly into the database opened the reset form, updated the password, allowed the new password, rejected the old one, and could not be reused (9/9 browser checks). No recovery email was delivered in this test.
- Secure email change: synthetic tokens for both addresses were accepted, the first displayed the pending notice, the second updated the account and identity, and a reused token was rejected (8/8 browser checks). Actual email-change delivery was not tested.
- The real forgot-password request returned HTTP 429 `over_email_send_rate_limit`; the UI displayed a retry-later message. Resend and SMTP delivery remain untested. Two signup messages were delivered by Supabase's default mailer, not Resend.
- Automated QA: 119/119 checks passed using database-created disposable accounts and synthetic tokens. This suite does not prove email delivery. TypeScript and lint checks passed for the auth changes before the final documentation/comment edits. The production build and full browser sweep have not been rerun since these changes.

## Security and operational notes

Confirmation links are single-use and expiry-limited; recovery redirects are fixed to the reset page, and other return paths are validated as local. Database row-level security and protected routes were checked in the QA suite. The database has 12 applied migrations including the recent hardening migrations; not every individual new policy or trigger has had a dedicated regression test.

Email security scanners can open one-time links before a user does. The current confirmation handler verifies on GET, so the token-hash template alone does not guarantee protection from link prefetching. Consider a non-consuming landing page with an explicit confirmation action or an OTP flow, and test with your email provider/security tools. Do not enable link tracking.

No production deployment has been made. Separately, the remaining production-readiness work includes admin add/edit forms, a fresh production build, broader browser testing, and deployment when authorized.
