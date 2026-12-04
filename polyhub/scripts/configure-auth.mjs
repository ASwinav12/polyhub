// Applies the PolyHub e-mail authentication settings to the linked Supabase
// project through the Management API (https://api.supabase.com/v1).
//
//   SUPABASE_ACCESS_TOKEN=sbp_... SITE_URL=https://polyhub.example.com node scripts/configure-auth.mjs
//   node scripts/configure-auth.mjs --dry-run     # prints the request body, sends nothing
//
// The access token is read from the environment only. It is never written to a
// file and the application itself never needs it.
//
// SMTP is optional. With --smtp it is sent only when every variable is set:
//   SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SMTP_ADMIN_EMAIL SMTP_SENDER_NAME
// The password goes to Supabase and nowhere else.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');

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

const env = { ...loadEnv(), ...process.env };
const projectRef = env.SUPABASE_PROJECT_REF;
const siteUrl = (env.SITE_URL ?? '').replace(/\/+$/, '');
const rateLimit = Number(env.RATE_LIMIT_EMAIL_SENT ?? 100);

if (!projectRef) fail('SUPABASE_PROJECT_REF is missing (.env.local).');
if (!/^https:\/\/[^\s/]+$/.test(siteUrl)) {
  fail('SITE_URL must be the public https:// origin of the deployed site, for example https://polyhub.example.com');
}
if (!Number.isInteger(rateLimit) || rateLimit < 2) fail('RATE_LIMIT_EMAIL_SENT must be an integer of at least 2.');

const template = (name) => readFileSync(join(root, 'supabase', 'email-templates', `${name}.html`), 'utf8').trim();

const payload = {
  site_url: siteUrl,
  // The app sends emailRedirectTo / redirectTo values of the form
  // <origin>/auth/confirm?next=..., so only that path is allowed.
  uri_allow_list: [`${siteUrl}/auth/confirm*`, 'http://localhost:3000/auth/confirm*'].join(','),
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
};

if (args.has('--smtp')) {
  const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_ADMIN_EMAIL', 'SMTP_SENDER_NAME'];
  const missing = keys.filter((key) => !env[key]);
  if (missing.length > 0) fail(`--smtp needs ${missing.join(', ')}`);
  Object.assign(payload, {
    smtp_host: env.SMTP_HOST,
    smtp_port: Number(env.SMTP_PORT),
    smtp_user: env.SMTP_USER,
    smtp_pass: env.SMTP_PASS,
    smtp_admin_email: env.SMTP_ADMIN_EMAIL,
    smtp_sender_name: env.SMTP_SENDER_NAME,
    smtp_max_frequency: Number(env.SMTP_MAX_FREQUENCY ?? 60),
  });
}

const redacted = { ...payload, ...(payload.smtp_pass ? { smtp_pass: '***' } : {}) };

if (dryRun) {
  console.log(`PATCH https://api.supabase.com/v1/projects/${projectRef}/config/auth`);
  console.log(JSON.stringify(redacted, null, 2));
  process.exit(0);
}

const token = env.SUPABASE_ACCESS_TOKEN;
if (!token) fail('SUPABASE_ACCESS_TOKEN is missing. Create one at https://supabase.com/dashboard/account/tokens');

const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/config/auth`, {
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
  subjects: [applied.mailer_subjects_confirmation, applied.mailer_subjects_recovery, applied.mailer_subjects_email_change],
};
console.log(`Applied to ${projectRef}:`);
console.log(JSON.stringify(summary, null, 2));
