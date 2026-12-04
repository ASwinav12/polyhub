// Applies SQL files in supabase/migrations (in filename order) to the linked Supabase database.
// Usage: node scripts/migrate.mjs [--status]
// The database password is read from SUPABASE_DB_PASSWORD or .secrets/supabase-db-password.txt.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const root = new URL('..', import.meta.url).pathname;
const migDir = join(root, 'supabase', 'migrations');

function loadEnv() {
  const file = join(root, '.env.local');
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
      }),
  );
}

const env = { ...loadEnv(), ...process.env };
const projectRef = env.SUPABASE_PROJECT_REF;
const password = env.SUPABASE_DB_PASSWORD || (() => {
  const f = join(root, '.secrets', 'supabase-db-password.txt');
  return existsSync(f) ? readFileSync(f, 'utf8').trim() : undefined;
})();
if (!projectRef || !password) {
  console.error('Missing SUPABASE_PROJECT_REF or database password.');
  process.exit(1);
}

// The direct db.<ref> host is IPv6-only, so we use the Supavisor session pooler (IPv4).
const poolerRegion = env.SUPABASE_POOLER_REGION || 'ap-south-1';
const client = new Client({
  host: env.SUPABASE_POOLER_HOST || `aws-1-${poolerRegion}.pooler.supabase.com`,
  port: Number(env.SUPABASE_POOLER_PORT || 5432),
  user: `postgres.${projectRef}`,
  password,
  database: 'postgres',
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 20000,
});

await client.connect();
try {
  await client.query(`
    create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (
      version text primary key,
      statements text[],
      name text
    );`);

  const files = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await client.query('select version from supabase_migrations.schema_migrations');
  const applied = new Set(rows.map((r) => r.version));

  if (process.argv.includes('--status')) {
    for (const f of files) {
      const v = f.split('_')[0];
      console.log(`${applied.has(v) ? 'applied' : 'pending'}  ${f}`);
    }
  } else {
    for (const f of files) {
      const version = f.split('_')[0];
      if (applied.has(version)) continue;
      const sql = readFileSync(join(migDir, f), 'utf8');
      console.log(`Applying ${f} ...`);
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query(
          'insert into supabase_migrations.schema_migrations (version, statements, name) values ($1, $2, $3)',
          [version, [sql], f.replace(/^\d+_/, '').replace(/\.sql$/, '')],
        );
        await client.query('commit');
        console.log(`  ok`);
      } catch (err) {
        await client.query('rollback');
        console.error(`  FAILED: ${err.message}`);
        if (err.position) {
          const pos = Number(err.position);
          console.error('  near: ' + sql.slice(Math.max(0, pos - 120), pos + 120));
        }
        process.exitCode = 1;
        break;
      }
    }
  }
} finally {
  await client.end();
}
