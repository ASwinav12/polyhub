import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { extractPdfText } from "@/lib/analysis/extract-text";
import { classifyDocument } from "@/lib/analysis/classify";
import { DEFAULT_REVISION, detectExplicitRevisionMarkers, parseRevisionScheme } from "@/lib/revisions";
import { MAX_FILE_SIZE_BYTES } from "@/lib/constants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46]; // %PDF

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Please sign in to analyse documents." }, 401);

  const { data: allowed, error: limitError } = await supabase.rpc("check_rate_limit", {
    p_action: "document_analysis",
    p_limit: 30,
    p_window_seconds: 3600,
  });
  if (limitError) return json({ error: "Could not verify the request. Please try again." }, 500);
  if (!allowed) return json({ error: "You have analysed many documents recently. Please wait a while." }, 429);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Expected a multipart form with a PDF file." }, 400);
  }

  const file = form.get("file");
  const courseId = String(form.get("courseId") ?? "");
  if (!(file instanceof File)) return json({ error: "Choose a PDF file." }, 400);
  if (file.type !== "application/pdf") return json({ error: "Only PDF files are accepted." }, 415);
  if (file.size === 0 || file.size > MAX_FILE_SIZE_BYTES) {
    return json({ error: "The file must be between 1 byte and 10 MB." }, 413);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!PDF_MAGIC.every((byte, index) => bytes[index] === byte)) {
    return json({ error: "This file is not a valid PDF." }, 415);
  }

  // SHA-256 of the exact bytes, used for duplicate detection.
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const fileHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");

  let extracted: Awaited<ReturnType<typeof extractPdfText>>;
  try {
    extracted = await extractPdfText(bytes);
  } catch {
    return json({ error: "This PDF could not be read. It may be encrypted or damaged." }, 422);
  }

  const [courses, branches, semesters, subjects, duplicate] = await Promise.all([
    supabase.from("courses").select("id, name, slug").eq("is_active", true),
    supabase.from("branches").select("id, name, code, course_id").eq("is_active", true),
    supabase.from("semesters").select("id, number, course_id").eq("is_active", true),
    supabase.from("subjects").select("id, code, name, course_id, branch_id, applicable_branch_ids, semester_id, revision").eq("is_active", true),
    supabase.rpc("check_duplicate_hash", { p_hash: fileHash }),
  ]);

  const catalog = {
    courses: courses.data ?? [],
    branches: branches.data ?? [],
    semesters: semesters.data ?? [],
    subjects: (subjects.data ?? []).map((s) => ({
      ...s,
      revision: parseRevisionScheme(s.revision) ?? DEFAULT_REVISION,
    })),
  };
  const resolvedCourseId = catalog.courses.some((course) => course.id === courseId)
    ? courseId
    : (catalog.courses.find((course) => course.slug === "diploma-engineering-technology")?.id ?? catalog.courses[0]?.id ?? "");

  const suggestion = classifyDocument({
    text: extracted.text,
    fileName: file.name,
    catalog,
    courseId: resolvedCourseId,
    revision: detectExplicitRevisionMarkers(extracted.text.slice(0, 1500))[0]?.revision ?? DEFAULT_REVISION,
  });

  const counts = (duplicate.data ?? {}) as { own_matches?: number; other_matches?: number; published_matches?: number };
  const totalMatches = (counts.own_matches ?? 0) + (counts.other_matches ?? 0) + (counts.published_matches ?? 0);

  // Optional AI integration point. Disabled unless the operator explicitly
  // configures it; the deterministic result above is always returned.
  const aiEnabled = process.env.AI_ANALYSIS_ENABLED === "true" && Boolean(process.env.AI_ANALYSIS_ENDPOINT);
  let ai: { used: boolean; note: string } = {
    used: false,
    note: "AI classification is disabled. Deterministic rules were used.",
  };
  if (aiEnabled) {
    ai = { used: false, note: "AI classification was requested but is not configured for this deployment." };
  }

  return json({
    file: { name: file.name, size: file.size, hash: fileHash, pageCount: extracted.pageCount, textTruncated: extracted.truncated },
    textPreview: extracted.text.slice(0, 6000),
    suggestion,
    duplicate: {
      own: counts.own_matches ?? 0,
      others: counts.other_matches ?? 0,
      published: counts.published_matches ?? 0,
      isDuplicate: totalMatches > 0,
      // Only tell the student about their own uploads and already published files.
      warning:
        (counts.own_matches ?? 0) > 0
          ? "You have already submitted this exact file."
          : (counts.published_matches ?? 0) > 0
            ? "This file is already published in the library."
            : (counts.other_matches ?? 0) > 0
              ? "A very similar file has been submitted by someone else and is awaiting review."
              : null,
    },
    ai,
  });
}
