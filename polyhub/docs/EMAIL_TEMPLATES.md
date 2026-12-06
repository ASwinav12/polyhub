# E-mail authentication

PolyHub sends three kinds of e-mail through Supabase Auth: account
confirmation, password reset and e-mail change. All links go through
`/auth/confirm`, which verifies the token, creates the session cookie and
continues to the destination.

| Link | Destination |
| --- | --- |
| Confirm signup | `/dashboard` |
| Reset password | `/reset-password` |
| Change email address | `/dashboard?tab=settings` |

The route accepts two link shapes:

- `?token_hash=…&type=…` — works in any browser. The templates below use it.
- `?code=…` — a PKCE authorization code, which only works in the browser that started that flow.

**Production note (2026-12-06):** Site URL is `https://polyhub-beta.vercel.app` and the three custom `token_hash` templates are applied — **but all three have a stray leading `html` line** from copying the code-fence info string. Copy ONLY the `<h2>…</p>` HTML below (never the ```` ```html ```` line). An invite template (`invite-user.html`) is also provided and routes to `/set-password`.

## Settings

| Setting | Value | Set by |
| --- | --- | --- |
| Site URL | `https://polyhub-beta.vercel.app` (production) | Live / `configure-auth.mjs` |
| Redirect URLs | `https://polyhub-beta.vercel.app/**`, `/auth/confirm*`, `http://localhost:3000/**`, `http://localhost:3100/**`, current `https://*-<sandbox>.e2b.app/**` (merged, never wiped) | Live / `configure-auth.mjs` |
| Confirm email | On (`mailer_autoconfirm = false`) | Already enabled |
| Secure email change | On | already on |
| Minimum password length | 8 | Dashboard (live still 6) / `configure-auth.mjs` |
| Email sending rate limit | 30/hour currently live (100/hour via script default) | Dashboard / `configure-auth.mjs` |
| SMTP | Resend `smtp.resend.com:465` — **sender must NOT be `@gmail.com`** (currently broken; see `EMAIL_AUTH_REPORT.md`) | Dashboard / `--smtp-sender` |

The email rate limit applies to the whole project as soon as Confirm email is
on. Supabase's default is 2 per hour, which is enough for testing only.

## Templates

Dashboard: **Authentication → Email Templates**. The bodies are also stored in
`supabase/email-templates/` and are what the script sends.

**Confirm signup** — subject: `Confirm your PolyHub account`

```html
<h2>Confirm your PolyHub account</h2>
<p>Welcome to PolyHub.</p>
<p>Confirm your email address to finish creating your account:</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=signup&amp;next=/dashboard">Confirm my email address</a></p>
<p>If you did not create this account, you can ignore this email.</p>
```

**Reset password** — subject: `Reset your PolyHub password`

```html
<h2>Reset your PolyHub password</h2>
<p>We received a request to reset the password for {{ .Email }}.</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=recovery&amp;next=/reset-password">Choose a new password</a></p>
<p>This link expires in one hour. If you did not request it, your password has not changed.</p>
```

**Change email address** — subject: `Confirm your new email address`

```html
<h2>Confirm your new email address</h2>
<p>You asked to change the email address of your PolyHub account to {{ .NewEmail }}.</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=email_change&amp;next=%2Fdashboard%3Ftab%3Dsettings">Confirm this address</a></p>
<p>If you did not request this change, you can ignore this email.</p>
```

With Secure email change on, the change-email template is sent to both the
current and the new address, and the address changes after both links are
opened.

`{{ .SiteURL }}` is the configured Site URL: currently localhost. It must be updated to the actual HTTPS production origin before launch. These templates use fixed destinations rather than preserving a requested `next` path.

## Apply everything at once

The script sends the settings above to the Supabase Management API. It needs a
personal access token from
<https://supabase.com/dashboard/account/tokens>.

```bash
SUPABASE_ACCESS_TOKEN=sbp_... SITE_URL=https://your-domain.com node scripts/configure-auth.mjs
node scripts/configure-auth.mjs --dry-run    # prints the request body, sends nothing
```

To include SMTP, add `--smtp` and the variables listed below.

## SMTP

The current project email sending rate limit is 2 per hour. Supabase’s built-in mailer is for testing and has delivery restrictions. Configure Resend before launch.

Dashboard: **Authentication → Emails → SMTP Settings**. These six values are
what is needed:

| Field | Meaning |
| --- | --- |
| Sender email address | The address the e-mails come from. It must be verified with your provider. |
| Sender name | Display name, for example `PolyHub` |
| Host | SMTP host name of the provider |
| Port | `465` (implicit TLS) or `587` (STARTTLS) |
| Username | Provider's SMTP username |
| Password | Provider's SMTP password or API key |

Common providers:

| Provider | Host | Port | Username | Password |
| --- | --- | --- | --- | --- |
| Resend | `smtp.resend.com` | 465 | `resend` | API key (`re_…`) |
| SendGrid | `smtp.sendgrid.net` | 465 | `apikey` | API key (`SG.…`) |
| Postmark | `smtp.postmarkapp.com` | 587 | Server API token | the same Server API token |
| Amazon SES | `email-smtp.<region>.amazonaws.com` | 587 | SMTP username | SMTP password (generated in SES) |
| Mailgun | `smtp.mailgun.org` | 587 | `postmaster@<your-domain>` | SMTP password |
| Google Workspace | `smtp.gmail.com` | 465 | full address | App password (2-step verification required) |

For Resend, verify your sending domain and use a sender address on that domain. Disable link tracking, which can interfere with one-time links. Keep the API key private; do not paste it into chat.

The credentials live only in Supabase. The Next.js application never reads
them, so nothing is added to `.env.local`, to Vercel's environment variables or
to Git.

## After changing the settings

1. Register a new account with an address you can read.
2. Open the confirmation link and check that you land on the dashboard.
3. Use "Forgot your password?" and check that you land on the password form.
4. Change the e-mail address in Dashboard → Settings and confirm both links.

## Verification status

Confirmation, sign-in, session persistence and sign-out were tested against the live project. The confirmation route was tested with the hash from a delivered signup email; the actual default email link was not validated and is not compatible as explained above. Password recovery and secure email change were tested using synthetic database-issued tokens, not delivered emails. A real reset request returned HTTP 429 (`over_email_send_rate_limit`). SMTP, the dashboard templates, resend, and real recovery and change-email delivery remain to be tested after configuration. The automated QA suite uses database fixtures and does not test email delivery.

**Invite user** — subject: `You are invited to PolyHub`

```html
<h2>You've been invited to PolyHub</h2>
<p>An administrator invited {{ .Email }} to join PolyHub.</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=invite&amp;next=/set-password">Accept invitation and set your password</a></p>
<p>This link expires shortly. If you were not expecting this invitation, you can ignore this email.</p>
```

## Resend sender rules (critical)

- **Never** use a `@gmail.com` (or Yahoo/Outlook/iCloud) address as the Resend sender — Resend rejects it at SMTP time and Supabase rolls back every signup/recovery/email-change send.
- `onboarding@resend.dev` works immediately **only to the Resend account owner's own email** (`aswinav277@gmail.com` and `+aliases`).
- Sending to students at arbitrary addresses requires adding and verifying your own domain in **Resend → Domains** and using e.g. `noreply@your-domain.com`.
