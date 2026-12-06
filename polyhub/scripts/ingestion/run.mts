/**
 * PolyHub verified educational resource ingestion CLI.
 *
 * No service-role key is used anywhere:
 *  - Live runs sign in with POLYHUB_ADMIN_EMAIL / POLYHUB_ADMIN_PASSWORD using
 *    the publishable key (in-memory session, nothing persisted to disk). Storage
 *    RLS on `materials` / `submissions` therefore sees a real admin JWT.
 *  - Dry-runs also work with CRON_SECRET alone (hashed server-side in
 *    notification_sync_auth). CRON_SECRET can NEVER publish live resources.
 *
 * Examples:
 *   npm run ingestion -- --dry-run --source=nss_pandalam --limit=4
 *   npm run ingestion -- --dry-run --json
 *   POLYHUB_ADMIN_EMAIL=... POLYHUB_ADMIN_PASSWORD=... npm run ingestion -- --limit=4
 *   npm run ingestion -- --check --query="Communication Skills"
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { SyncCaller } from "@/lib/sbte/sync";
import { INGESTION_SOURCES, isIngestionSourceId, MAX_BATCH_LIMIT, type IngestionSourceId } from "@/lib/ingestion/config";
import { executeResourceIngestion, type IngestionSupabaseClient } from "@/lib/ingestion/pipeline";
import type { ProcessedItemResult } from "@/lib/ingestion/shared";
import { REVISION_SCHEMES, parseRevisionScheme, type RevisionScheme } from "@/lib/revisions";

const root = new URL("../../", import.meta.url).pathname;

function loadEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  const envFile = join(root, ".env.local");
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split("\n")) {
      const idx = line.indexOf("=");
      if (idx > 0 && !line.trim().startsWith("#")) {
        const key = line.slice(0, idx).trim();
        if (env[key] === undefined) {
          env[key] = line
            .slice(idx + 1)
            .trim()
            .replace(/^["']|["']$/g, "");
        }
      }
    }
  }
  return env;
}

type CliOptions = {
  dryRun: boolean;
  force: boolean;
  check: boolean;
  json: boolean;
  source: IngestionSourceId | null;
  revision: RevisionScheme | null;
  limit?: number;
  batches: number;
  query?: string;
};

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = { dryRun: false, force: false, check: false, json: false, source: null, revision: null, batches: 1 };
  for (const arg of argv) {
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--check") opts.check = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(`PolyHub resource ingestion

Usage: tsx scripts/ingestion/run.mts [flags]

  --dry-run            Discover, download, extract, verify & dedup without writing anything
  --source=<id>        ${Object.keys(INGESTION_SOURCES).join(" | ")} (default: all)
  --revision=<scheme>  ${REVISION_SCHEMES.join(" | ")} (default: all verified revisions)
  --limit=<1-${MAX_BATCH_LIMIT}>         PDFs per batch (default: app_settings ingestion.batch_size, 4)
  --batches=<1-50>     Consecutive live batches to run until the queue is empty (default: 1)
  --force              Bypass cooldown and retry quarantined/failed items (admin only)
  --check              Print catalog counts, queue status, dedup totals and search hits only
  --query=<text>       With --check, run global_search(<text>) and print matching resources
  --json               Print machine-readable JSON
`);
      process.exit(0);
    } else if (arg.startsWith("--source=")) {
      const value = arg.slice("--source=".length);
      if (!isIngestionSourceId(value)) throw new Error(`Unknown --source "${value}".`);
      opts.source = value;
    } else if (arg.startsWith("--revision=")) {
      const value = parseRevisionScheme(arg.slice("--revision=".length));
      if (!value) throw new Error(`Unknown --revision (expected ${REVISION_SCHEMES.join(" | ")}).`);
      opts.revision = value;
    } else if (arg.startsWith("--limit=")) {
      const n = Number(arg.slice("--limit=".length));
      if (!Number.isInteger(n) || n < 1 || n > MAX_BATCH_LIMIT) throw new Error(`--limit must be 1..${MAX_BATCH_LIMIT}`);
      opts.limit = n;
    } else if (arg.startsWith("--batches=")) {
      const n = Number(arg.slice("--batches=".length));
      if (!Number.isInteger(n) || n < 1 || n > 50) throw new Error("--batches must be 1..50");
      opts.batches = n;
    } else if (arg.startsWith("--query=")) {
      opts.query = arg.slice("--query=".length).trim();
    } else {
      throw new Error(`Unknown argument "${arg}". Use --help.`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) {
    throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local.");
  }

  const supabase = createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const email = env.POLYHUB_ADMIN_EMAIL?.trim();
  const password = env.POLYHUB_ADMIN_PASSWORD ?? "";
  const cronSecret = env.CRON_SECRET?.trim();
  let caller: SyncCaller;

  if (email || password) {
    if (!email || !password) throw new Error("Set both POLYHUB_ADMIN_EMAIL and POLYHUB_ADMIN_PASSWORD.");
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) throw new Error(`Admin sign-in failed: ${error?.message ?? "no user returned"}`);
    caller = { kind: "admin", userId: data.user.id };
  } else if (opts.dryRun && cronSecret) {
    caller = { kind: "cron", secret: cronSecret };
  } else if (opts.check) {
    // Public published counts + search work without auth; queue stats need admin/cron.
    caller = { kind: "cron", secret: cronSecret ?? "" };
  } else {
    throw new Error(
      opts.dryRun
        ? "Dry-run needs CRON_SECRET or POLYHUB_ADMIN_EMAIL/POLYHUB_ADMIN_PASSWORD."
        : "Live ingestion requires POLYHUB_ADMIN_EMAIL and POLYHUB_ADMIN_PASSWORD (no service-role key is used). For a read-only preview pass --dry-run with CRON_SECRET.",
    );
  }

  const client = supabase as unknown as IngestionSupabaseClient;

  if (opts.check) {
    const report = await runCheck(supabase, caller, cronSecret, opts.query);
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else printCheck(report);
    await supabase.auth.signOut().catch(() => undefined);
    return;
  }

  // Fail fast if the signed-in account is not actually a moderator/super_admin.
  const syncSecret = caller.kind === "cron" ? caller.secret : null;
  const { data: statusData, error: statusError } = await supabase.rpc("resource_ingestion_status", {
    p_sync_secret: syncSecret ?? undefined,
  });
  if (statusError) throw new Error(`Ingestion status check failed: ${statusError.message}`);
  const isAdmin = Boolean((statusData as { caller_is_admin?: boolean } | null)?.caller_is_admin);
  if (!opts.dryRun && !isAdmin) {
    throw new Error("Signed-in user is not a moderator or super_admin; live ingestion would be rejected by storage RLS.");
  }

  const runs: Record<string, unknown>[] = [];
  let exitCode = 0;
  const totalBatches = opts.dryRun ? 1 : opts.batches;

  for (let batch = 1; batch <= totalBatches; batch += 1) {
    if (!opts.json) {
      console.error(
        `\n[batch ${batch}/${totalBatches}] ${opts.dryRun ? "DRY RUN (no writes)" : "LIVE"} · source=${opts.source ?? "all"} · revision=${opts.revision ?? "all"} · limit=${opts.limit ?? "default"} · mode=${(statusData as { mode?: string }).mode}`,
      );
    }
    const result = await executeResourceIngestion({
      supabase: client,
      caller,
      dryRun: opts.dryRun,
      source: opts.source,
      revision: opts.revision,
      limit: opts.limit,
      force: opts.force,
      triggerSource: caller.kind === "admin" ? (opts.force ? "admin" : "cli") : "cron",
    });
    runs.push(result.body);
    if (!opts.json) printRun(result.body);
    if (result.httpStatus >= 400) {
      exitCode = 1;
      break;
    }
    const remaining = Number(result.body.remaining ?? 0);
    const inserted = Number(result.body.inserted ?? 0) + Number(result.body.queued ?? 0);
    if (opts.dryRun || remaining === 0 || (inserted === 0 && Number(result.body.failed ?? 0) > 0)) break;
  }

  if (!opts.dryRun && caller.kind === "admin") {
    const report = await runCheck(supabase, caller, null, opts.query);
    if (opts.json) runs.push({ verification: report });
    else {
      console.error("\n--- Post-run verification ---");
      printCheck(report);
    }
  }

  if (opts.json) console.log(JSON.stringify(totalBatches === 1 ? (runs[0] ?? {}) : { runs }, null, 2));
  if (caller.kind === "admin") await supabase.auth.signOut().catch(() => undefined);
  process.exitCode = exitCode;
}

function printRun(body: Record<string, unknown>) {
  const keys = [
    "status",
    "mode",
    "discovered",
    "inserted",
    "queued",
    "duplicate",
    "quarantined",
    "excluded",
    "failed",
    "remaining",
    "deferredByBudget",
    "cleanedUpUploads",
    "durationMs",
  ];
  const summary = keys.filter((k) => body[k] !== undefined).map((k) => `${k}=${String(body[k])}`);
  if (body.summary && typeof body.summary === "object") {
    for (const [k, v] of Object.entries(body.summary as Record<string, unknown>)) summary.push(`${k}=${String(v)}`);
  }
  console.error(summary.join("  "));
  if (body.byRevision && typeof body.byRevision === "object") {
    for (const [rev, r] of Object.entries(body.byRevision as Record<string, Record<string, number>>)) {
      if (r.discovered > 0) console.error(`  rev ${rev}: discovered=${r.discovered} publish=${r.publish} duplicate=${r.duplicate} quarantined=${r.quarantined} failed=${r.failed}`);
    }
  }
  if (body.skippedNoOfficialSyllabus) console.error(`  skipped without official SITTTR syllabus for that revision: ${String(body.skippedNoOfficialSyllabus)}`);
  if (body.skippedCrossRevisionEntries) console.error(`  skipped cross-revision manifest entries: ${String(body.skippedCrossRevisionEntries)}`);
  if (body.message) console.error(`message: ${String(body.message)}`);
  const sources = (body.sources ?? []) as { source: string; status: string; candidates: number; errorMessage?: string }[];
  for (const s of sources) {
    console.error(`  source ${s.source}: ${s.status} (${s.candidates} candidates)${s.errorMessage ? ` — ${s.errorMessage}` : ""}`);
  }
  for (const item of (body.items ?? []) as ProcessedItemResult[]) {
    const label = item.resource ? `${item.resource.subjectCode} · ${item.resource.title}` : item.candidate.fileName;
    const dedup = item.resource?.dedupKey ? `\n      dedup=${item.resource.dedupKey}` : "";
    const hash = item.fileHash ? `\n      sha256=${item.fileHash}` : "";
    console.error(`  [${item.outcome}] ${label}${item.reason ? `\n      ${item.reason}` : ""}${dedup}${hash}`);
  }
}

async function runCheck(
  supabase: ReturnType<typeof createClient<Database>>,
  caller: SyncCaller,
  cronSecret: string | null | undefined,
  query?: string,
) {
  const tables = ["study_materials", "previous_year_papers", "important_questions"] as const;
  const published: Record<string, number | null> = {};
  const ingested: Record<string, number | null> = {};
  for (const table of tables) {
    const pub = await supabase.from(table).select("id", { count: "exact", head: true }).eq("is_published", true);
    published[table] = pub.count;
    const ing = await supabase
      .from(table)
      .select("id", { count: "exact", head: true })
      .not("ingestion_source", "is", null);
    ingested[table] = ing.count;
  }

  let status: unknown = null;
  if (caller.kind === "admin" || cronSecret) {
    const { data } = await supabase.rpc("resource_ingestion_status", {
      p_sync_secret: caller.kind === "cron" ? caller.secret : undefined,
    });
    status = data;
  }

  let search: unknown = null;
  if (query) {
    const { data, error } = await supabase.rpc("global_search", { p_query: query, p_limit: 10 });
    search = error ? { error: error.message } : { query, hits: (data ?? []).length, results: data };
  }

  return { published, ingested, status, search };
}

function printCheck(report: {
  published: Record<string, number | null>;
  ingested: Record<string, number | null>;
  status: unknown;
  search: unknown;
}) {
  console.error("Published / ingested catalog counts:");
  for (const table of Object.keys(report.published)) {
    console.error(`  ${table}: published=${report.published[table]} ingested=${report.ingested[table]}`);
  }
  const st = report.status as {
    mode?: string;
    enabled?: boolean;
    counts?: Record<string, number>;
    excluded_total?: number;
    runs?: { started_at: string; status: string; inserted_count: number; duplicate_count: number; quarantined_count: number; remaining_count: number }[];
  } | null;
  if (st) {
    console.error(`Queue (enabled=${st.enabled}, mode=${st.mode}): ${JSON.stringify(st.counts)} excluded_total=${st.excluded_total}`);
    const last = st.runs?.[0];
    if (last) {
      console.error(
        `Last run ${last.started_at}: ${last.status} inserted=${last.inserted_count} duplicate=${last.duplicate_count} quarantined=${last.quarantined_count} remaining=${last.remaining_count}`,
      );
    }
  }
  const search = report.search as { query: string; hits: number; results: { kind: string; title: string; url: string }[] } | null;
  if (search && "hits" in search) {
    console.error(`global_search("${search.query}"): ${search.hits} hit(s)`);
    for (const hit of search.results.slice(0, 5)) console.error(`  [${hit.kind}] ${hit.title} -> ${hit.url}`);
  }
}

main().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
