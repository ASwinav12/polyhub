import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_PAGES_HARD_LIMIT } from "@/lib/sbte/config";
import {
  authorizeSyncRequest,
  executeNotificationSync,
  type SyncSupabaseClient,
} from "@/lib/sbte/sync";
import { createServerSupabase } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const syncBodySchema = z.object({
  force: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  pages: z.number().int().min(1).max(MAX_PAGES_HARD_LIMIT).optional(),
});

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(typeof body.retryAfterSeconds === "number" && status === 429
        ? { "Retry-After": String(body.retryAfterSeconds) }
        : {}),
    },
  });
}

function revalidateNotificationPages() {
  revalidatePath("/notifications");
  revalidatePath("/");
  revalidatePath("/admin");
}

async function handle(
  request: Request,
  input: { force?: boolean; dryRun?: boolean; pages?: number },
) {
  const supabase = (await createServerSupabase()) as unknown as SyncSupabaseClient;
  const caller = await authorizeSyncRequest(request, supabase);
  if (!caller) {
    return json(
      { status: "error", error: "unauthorized", message: "A valid CRON_SECRET bearer token or admin session is required." },
      401,
    );
  }

  const result = await executeNotificationSync({
    supabase,
    caller,
    force: input.force,
    dryRun: input.dryRun,
    pages: input.pages,
    revalidate: revalidateNotificationPages,
  });
  return json(result.body, result.httpStatus);
}

/** Vercel Cron invokes GET with `Authorization: Bearer $CRON_SECRET`. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  return handle(request, { dryRun: searchParams.get("dryRun") === "1" });
}

/** Admin console ("Sync now" / dry run) and external schedulers (GitHub Actions, cron-job.org). */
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
  const parsed = syncBodySchema.safeParse(raw);
  if (!parsed.success) {
    return json(
      {
        status: "error",
        error: "invalid_input",
        message: parsed.error.issues[0]?.message ?? "Invalid sync options.",
      },
      400,
    );
  }
  return handle(request, parsed.data);
}
