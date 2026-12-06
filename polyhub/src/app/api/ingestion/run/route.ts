import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { INGESTION_SOURCE_IDS, MAX_BATCH_LIMIT } from "@/lib/ingestion/config";
import { executeResourceIngestion, type IngestionSupabaseClient } from "@/lib/ingestion/pipeline";
import { authorizeSyncRequest, type SyncSupabaseClient } from "@/lib/sbte/sync";
import { createServerSupabase } from "@/lib/supabase/server";
import { REVISION_SCHEMES, parseRevisionScheme, type RevisionScheme } from "@/lib/revisions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const runBodySchema = z.object({
  dryRun: z.boolean().optional(),
  force: z.boolean().optional(),
  source: z.enum(INGESTION_SOURCE_IDS).nullish(),
  revision: z.enum(REVISION_SCHEMES).nullish(),
  limit: z.number().int().min(1).max(MAX_BATCH_LIMIT).optional(),
});

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(typeof body.retryAfterSeconds === "number" && (status === 429 || body.status === "cooldown")
        ? { "Retry-After": String(body.retryAfterSeconds) }
        : {}),
    },
  });
}

function revalidateLibraryPages() {
  revalidatePath("/materials");
  revalidatePath("/question-papers");
  revalidatePath("/important-questions");
  revalidatePath("/admin");
  revalidatePath("/");
}

async function handle(
  request: Request,
  input: {
    dryRun?: boolean;
    force?: boolean;
    source?: (typeof INGESTION_SOURCE_IDS)[number] | null;
    revision?: RevisionScheme | null;
    limit?: number;
  },
) {
  const serverClient = await createServerSupabase();
  const supabase = serverClient as unknown as SyncSupabaseClient & IngestionSupabaseClient;
  const caller = await authorizeSyncRequest(request, supabase);
  if (!caller) {
    return json(
      {
        status: "error",
        error: "unauthorized",
        message: "A valid CRON_SECRET bearer token or admin session is required.",
      },
      401,
    );
  }

  const triggerSource = caller.kind === "admin" ? (input.force ? "admin" : "external") : "cron";
  const result = await executeResourceIngestion({
    supabase,
    caller,
    dryRun: input.dryRun ?? false,
    force: input.force ?? caller.kind === "admin",
    source: input.source ?? null,
    revision: input.revision ?? null,
    limit: input.limit,
    triggerSource,
    revalidate: revalidateLibraryPages,
  });
  return json(result.body, result.httpStatus);
}

/**
 * Scheduled batch entry point (Vercel Cron / external scheduler). Bearer-only
 * callers can run discovery + `?dryRun=1`; live publishing requires an admin
 * session because storage RLS intentionally requires an admin JWT (no
 * service-role key is used anywhere).
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawSource = searchParams.get("source");
  const source = INGESTION_SOURCE_IDS.find((id) => id === rawSource) ?? null;
  const revision = parseRevisionScheme(searchParams.get("revision"));
  const rawLimit = Number(searchParams.get("limit"));
  return handle(request, {
    dryRun: searchParams.get("dryRun") === "1" || searchParams.get("dryRun") === "true",
    force: searchParams.get("force") === "1",
    source,
    revision,
    limit: Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(MAX_BATCH_LIMIT, rawLimit) : undefined,
  });
}

/** Admin console ("Preview batch" / "Run batch") and CLI. */
export async function POST(request: Request) {
  let raw: unknown = {};
  const contentLength = request.headers.get("content-length");
  if (contentLength !== "0") {
    try {
      const text = await request.text();
      raw = text.trim() ? JSON.parse(text) : {};
    } catch {
      return json({ status: "error", error: "invalid_json", message: "Expected a JSON body." }, 400);
    }
  }
  const parsed = runBodySchema.safeParse(raw);
  if (!parsed.success) {
    return json(
      {
        status: "error",
        error: "invalid_input",
        message: parsed.error.issues[0]?.message ?? "Invalid ingestion options.",
      },
      400,
    );
  }
  return handle(request, parsed.data);
}
