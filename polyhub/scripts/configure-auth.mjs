// Applies the PolyHub e-mail authentication settings to the linked Supabase
// project through the Management API (https://api.supabase.com/v1).
//
//   SUPABASE_ACCESS_TOKEN=sbp_... SITE_URL=https://polyhub-beta.vercel.app node scripts/configure-auth.mjs
//   node scripts/configure-auth.mjs --dry-run     # prints the request body, sends nothing
//
// The access token is read from the environment only. It is never written to a
// file and the application itself never needs it.
//
// Redirect URLs already configured on the project are PRESERVED and merged with
// the production origin and localhost:3000 / localhost:3100 entries.
//
// SMTP modes (none of them print secrets):
//   (default)       Do not touch SMTP settings at all.
//   --smtp-sender   Update only SMTP_ADMIN_EMAIL / SMTP_SENDER_NAME (plus optional
//                   SMTP_HOST/SMTP_PORT/SMTP_USER). The stored smtp_pass is left
//                   untouched — you do NOT need to re-enter the API key.
//   --smtp          Full SMTP setup; requires SMTP_HOST SMTP_PORT SMTP_USER
//                   SMTP_PASS SMTP_ADMIN_EMAIL SMTP_SENDER_NAME.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const updateSenderOnly = args.has('--smtp-sender');
const fullSmtp = args.has('--smtp');

if (updateSenderOnly && fullSmtp) fail('Pass either --smtp-sender or --smtp, not both.');

function loadEnv() {
  const file = join(root, '.env.local');
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
      .map((line) => {
        const i = line.indexOf('=');
        return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
      }),
  );
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

// Free-mail / consumer mailbox domains cannot be verified as sending domains on
// Resend (or any domain-authenticated SMTP provider). Using one as MAIL FROM
// makes Resend reject every message at SMTP time, so GoTrue rolls back the send
// and returns HTTP 500 for signup, recovery, resend and email change.
const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'outlook.com', 'hotmail.com',
  'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
  'gmx.com', 'zoho.com', 'yandex.com',
]);

export function cleanTemplateBody(raw) {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/^\s*```(?:html)?\s*\r?\n/i, '')
    .replace(/\r?\n```\s*$/, '')
    .replace(/^html\s*\r?\n(?=\s*<)/i, '')
    .trim();
}

function validateSender(sender, host, allowUnverified) {
  const email = String(sender ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(`Invalid SMTP_ADMIN_EMAIL: "${sender}"`);
  const domain = email.split('@')[1];
  if (email === 'onboarding@resend.dev') {
    console.warn(
      'WARNING: onboarding@resend.dev only delivers to the Resend account owner\'s own email address (including +aliases). ' +
      'Verify a custom domain in Resend before emailing students.',
    );
    return email;
  }
  if (FREE_MAIL_DOMAINS.has(domain) && !allowUnverified) {
    fail(
      `Refusing SMTP sender "${email}": @${domain} cannot be domain-verified on ${host || 'Resend'}, so every auth email will be rejected. ` +
      'Use an address on your verified domain (e.g. noreply@your-domain.com), or onboarding@resend.dev for owner-only testing.',
    );
  }
  return email;
}

const env = { ...loadEnv(), ...process.env };
const projectRef = env.SUPABASE_PROJECT_REF;
const siteUrl = (env.SITE_URL ?? '').replace(/\/+$/, '');
const rateLimit = Number(env.RATE_LIMIT_EMAIL_SENT ?? 100);
const token = env.SUPABASE_ACCESS_TOKEN;
const apiUrl = `https://api.supabase.com/v1/projects/${projectRef}/config/auth`;

if (!projectRef) fail('SUPABASE_PROJECT_REF is missing (.env.local).');
if (!/^https:\/\/[^\s/]+$/.test(siteUrl)) {
  fail('SITE_URL must be the public https:// origin of the deployed site, for example https://polyhub-beta.vercel.app');
}
if (!Number.isInteger(rateLimit) || rateLimit < 2) fail('RATE_LIMIT_EMAIL_SENT must be an integer of at least 2.');

// Merge with existing redirect URLs so preview/sandbox entries are never wiped.
let existingRedirects = [];
if (token) {
  const current = await fetch(apiUrl, { headers: { authorization: `Bearer ${token}` } });
  if (!current.ok) fail(`Could not read current auth config (${current.status}).`);
  const currentJson = await current.json();
  existingRedirects = String(currentJson.uri_allow_list ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
} else if (!dryRun) {
  fail('SUPABASE_ACCESS_TOKEN is missing. Create one at https://supabase.com/dashboard/account/tokens');
}

const extraRedirects = (env.EXTRA_REDIRECT_URLS ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
const uriAllowList = [
  ...new Set([
    `${siteUrl}/**`,
    `${siteUrl}/auth/confirm*`,
    'http://localhost:3000/**',
    'http://localhost:3100/**',
    ...existingRedirects,
    ...extraRedirects,
  ]),
].join(',');

const template = (name) => cleanTemplateBody(readFileSync(join(root, 'supabase', 'email-templates', `${name}.html`), 'utf8'));

const payload = {
  site_url: siteUrl,
  uri_allow_list: uriAllowList,
  mailer_autoconfirm: false,
  mailer_secure_email_change_enabled: true,
  password_min_length: 8,
  rate_limit_email_sent: rateLimit,
  mailer_subjects_confirmation: 'Confirm your PolyHub account',
  mailer_templates_confirmation_content: template('confirm-signup'),
  mailer_subjects_recovery: 'Reset your PolyHub password',
  mailer_templates_recovery_content: template('reset-password'),
  mailer_subjects_email_change: 'Confirm your new email address',
  mailer_templates_email_change_content: template('change-email'),
  mailer_subjects_invite: 'You are invited to PolyHub',
  mailer_templates_invite_content: template('invite-user'),
};

if (updateSenderOnly || fullSmtp) {
  const required = fullSmtp
    ? ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_ADMIN_EMAIL', 'SMTP_SENDER_NAME']
    : ['SMTP_ADMIN_EMAIL', 'SMTP_SENDER_NAME'];
  const missing = required.filter((key) => !env[key]);
  if (missing.length > 0) fail(`${fullSmtp ? '--smtp' : '--smtp-sender'} needs ${missing.join(', ')}`);

  const host = env.SMTP_HOST || 'smtp.resend.com';
  const sender = validateSender(env.SMTP_ADMIN_EMAIL, host, args.has('--allow-unverified-sender'));
  Object.assign(payload, {
    smtp_admin_email: sender,
    smtp_sender_name: env.SMTP_SENDER_NAME,
    smtp_max_frequency: Number(env.SMTP_MAX_FREQUENCY ?? 60),
    ...(env.SMTP_HOST ? { smtp_host: env.SMTP_HOST } : {}),
    ...(env.SMTP_PORT ? { smtp_port: Number(env.SMTP_PORT) } : {}),
    ...(env.SMTP_USER ? { smtp_user: env.SMTP_USER } : {}),
    // Only fullSmtp sends smtp_pass; omitting it preserves the stored secret.
    ...(fullSmtp ? { smtp_host: env.SMTP_HOST, smtp_port: Number(env.SMTP_PORT), smtp_user: env.SMTP_USER, smtp_pass: env.SMTP_PASS } : {}),
  });
}

const redacted = { ...payload, ...(payload.smtp_pass ? { smtp_pass: '***' } : {}) };

if (dryRun) {
  console.log(`PATCH ${apiUrl}`);
  console.log(JSON.stringify(redacted, null, 2));
  process.exit(0);
}

const response = await fetch(apiUrl, {
  method: 'PATCH',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(payload),
});
const text = await response.text();
if (!response.ok) {
  console.error(`Supabase answered ${response.status}: ${text}`);
  process.exit(1);
}

const applied = JSON.parse(text);
const summary = {
  site_url: applied.site_url,
  uri_allow_list: applied.uri_allow_list,
  mailer_autoconfirm: applied.mailer_autoconfirm,
  mailer_secure_email_change_enabled: applied.mailer_secure_email_change_enabled,
  password_min_length: applied.password_min_length,
  rate_limit_email_sent: applied.rate_limit_email_sent,
  smtp_host: applied.smtp_host ?? null,
  smtp_admin_email: applied.smtp_admin_email ?? null,
  subjects: [applied.mailer_subjects_confirmation, applied.mailer_subjects_recovery, applied.mailer_subjects_email_change],
  templates_clean: [applied.mailer_templates_confirmation_content, applied.mailer_templates_recovery_content, applied.mailer_templates_email_change_content]
    .every((body) => typeof body === 'string' && body.startsWith('<h2>')),
};
console.log(`Applied to ${projectRef}:`);
console.log(JSON.stringify(summary, null, 2));
