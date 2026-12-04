// Promotes an existing account to super admin (first-time setup only).
// Run by the project owner, who holds the database password. The application
// itself never uses this path: later role changes go through admin_set_user_role().
//
// Usage: node scripts/bootstrap-admin.mjs <email>
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const root = new URL('..', import.meta.url).pathname;
const env = { ...process.env };
const envFile = join(root, '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0 && !line.trim().startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
}

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!email) {
  console.error('Usage: node scripts/bootstrap-admin.mjs <email>');
  process.exit(1);
}

const client = new Client({
  host: env.SUPABASE_POOLER_HOST || 'aws-1-ap-south-1.pooler.supabase.com',
  port: 5432,
  user: `postgres.${env.SUPABASE_PROJECT_REF}`,
  password: env.SUPABASE_DB_PASSWORD || readFileSync(join(root, '.secrets', 'supabase-db-password.txt'), 'utf8').trim(),
  database: 'postgres',
  ssl: { rejectUnauthorized: false },
});

await client.connect();
try {
  const user = await client.query('select id, email from auth.users where lower(email) = $1', [email]);
  if (user.rowCount === 0) {
    console.error(`No account found for ${email}. Register in the app first.`);
    process.exit(1);
  }
  const { id } = user.rows[0];
  const result = await client.query(
    `insert into public.user_roles (user_id, role)
       values ($1, 'super_admin')
     on conflict (user_id) do update set role = 'super_admin', assigned_at = now()
     returning user_id, role`,
    [id],
  );
  console.log(`Super admin granted: ${result.rows[0].user_id} (${email})`);
} finally {
  await client.end();
}
