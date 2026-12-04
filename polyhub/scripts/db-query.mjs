// Runs a read-only SQL query against the linked database (dev tool).
// Usage: node scripts/db-query.mjs "select ..."
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const root = new URL('..', import.meta.url).pathname;
const env = { ...process.env };
const envFile = join(root, '.env.local');
if (existsSync(envFile)) {
  for (const l of readFileSync(envFile, 'utf8').split('\n')) {
    const i = l.indexOf('=');
    if (i > 0 && !l.trim().startsWith('#')) env[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
}
const pwFile = join(root, '.secrets', 'supabase-db-password.txt');
const client = new Client({
  host: env.SUPABASE_POOLER_HOST || `aws-1-ap-south-1.pooler.supabase.com`,
  port: 5432,
  user: `postgres.${env.SUPABASE_PROJECT_REF}`,
  password: env.SUPABASE_DB_PASSWORD || readFileSync(pwFile, 'utf8').trim(),
  database: 'postgres',
  ssl: { rejectUnauthorized: false },
});
await client.connect();
try {
  const res = await client.query(process.argv[2]);
  console.log(JSON.stringify(res.rows, null, 1));
} finally {
  await client.end();
}
