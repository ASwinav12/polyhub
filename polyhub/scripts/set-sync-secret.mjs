// Registers the SHA-256 hash of CRON_SECRET in public.notification_sync_auth so
// scheduled /api/notifications/sync runs can call ingest_sbte_notifications()
// with the publishable key — no service-role key is ever used.
//
// Usage:
//   node scripts/set-sync-secret.mjs              # hashes CRON_SECRET from .env.local / env
//   node scripts/set-sync-secret.mjs --generate   # generates a new 64-char hex secret, stores its hash and prints it once
//   node scripts/set-sync-secret.mjs <secret>     # hashes an explicit secret (>= 16 chars)
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

const root = new URL("..", import.meta.url).pathname;
const env = { ...process.env };
const envFile = join(root, ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const i = line.indexOf("=");
    if (i > 0 && !line.trim().startsWith("#") && env[line.slice(0, i).trim()] === undefined) {
      env[line.slice(0, i).trim()] = line
        .slice(i + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
}

const arg = process.argv[2];
const generated = arg === "--generate";
const secret = generated ? randomBytes(32).toString("hex") : (arg ?? env.CRON_SECRET ?? "").trim();

if (!secret) {
  console.error(
    "Missing CRON_SECRET. Set CRON_SECRET in .env.local, or run:\n  npm run db:set-sync-secret -- --generate",
  );
  process.exit(1);
}
if (secret.length < 16 || secret.length > 256) {
  console.error("CRON_SECRET must be between 16 and 256 characters (32 random bytes / 64 hex chars recommended).");
  process.exit(1);
}

const pwFile = join(root, ".secrets", "supabase-db-password.txt");
const password = env.SUPABASE_DB_PASSWORD || (existsSync(pwFile) ? readFileSync(pwFile, "utf8").trim() : "");
if (!env.SUPABASE_PROJECT_REF || !password) {
  console.error("Missing SUPABASE_PROJECT_REF or database password (SUPABASE_DB_PASSWORD / .secrets/supabase-db-password.txt).");
  process.exit(1);
}

const poolerRegion = env.SUPABASE_POOLER_REGION || "ap-south-1";
const client = new Client({
  host: env.SUPABASE_POOLER_HOST || `aws-1-${poolerRegion}.pooler.supabase.com`,
  port: Number(env.SUPABASE_POOLER_PORT || 5432),
  user: `postgres.${env.SUPABASE_PROJECT_REF}`,
  password,
  database: "postgres",
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 20000,
});

const secretHash = createHash("sha256").update(secret, "utf8").digest("hex");

await client.connect();
try {
  await client.query(
    `insert into public.notification_sync_auth (id, secret_hash, updated_at)
     values (true, $1, now())
     on conflict (id) do update set secret_hash = excluded.secret_hash, updated_at = now()`,
    [secretHash],
  );
  console.log("Notification sync secret hash registered (SHA-256 only; plaintext is never stored in Postgres).");
  if (generated) {
    console.log("\nGenerated CRON_SECRET (shown once — add it to .env.local and your hosting/GitHub secrets):");
    console.log(`CRON_SECRET=${secret}`);
  }
} catch (error) {
  if (error?.code === "42P01") {
    console.error("Table public.notification_sync_auth does not exist yet. Run `npm run db:migrate` first.");
  } else {
    console.error(`Failed to register sync secret: ${error.message}`);
  }
  process.exitCode = 1;
} finally {
  await client.end();
}
