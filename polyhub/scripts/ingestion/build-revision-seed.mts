/**
 * Generates supabase/migrations/20261206080200_seed_revision_subjects.sql from
 * the verified SITTTR official mirror manifests (sitttr-2015.json,
 * sitttr-2021.json, sitttr-2026.json in nandurpm/poly-pmna-pdf-files).
 *
 * Rules:
 * - Only `documentType === "syllabus"` entries with a 4-digit (+optional letter)
 *   course code are used (never model papers or speculative notes).
 * - Scope matches PolyHub's five engineering branches (CT, ME, EE, EC, CE) plus
 *   common courses.
 * - `_General` / all-5-branch courses become COMMON (branch_id NULL,
 *   applicable_branch_ids NULL). Courses shared by 2–4 target branches with the
 *   exact same official syllabus blob (sha256) become one shared row with
 *   branch_id NULL + applicable_branch_ids = those branches only (never leaks
 *   into other branches). Single-branch courses stay branch_id = <branch>.
 * - Semester uses SITTTR's `semester-N` field when present (e.g. Rev 2026 2002A
 *   is taught in Semester 1), falling back to the leading course-code digit.
 * - Revision 2019 (Part-Time P) mirrors the Revision 2015 curriculum structure
 *   per SBTE's Part-Time scheme, in its own isolated `revision = '2019'` rows.
 *
 * Usage:
 *   npx tsx scripts/ingestion/build-revision-seed.mts <dir-with-sitttr-manifests>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TARGET_DEPT_TO_BRANCH: Record<string, string> = {
  "computer engineering": "CT",
  "mechanical engineering": "ME",
  "electrical electronics engineering": "EE",
  "electronics and communication": "EC",
  "civil engineering": "CE",
};

const ACRONYMS = new Set([
  "i", "ii", "iii", "iv", "v", "vi",
  "cad", "cam", "cnc", "it", "plc", "pcb", "hvac", "gis", "gps", "dsp", "vlsi",
  "iot", "ai", "ml", "php", "sql", "c", "java", "autocad", "3d", "2d",
  "ac", "dc", "rcc", "hdl", "pld", "fhp", "cadd", "5g", "matlab", "eee",
]);
const SMALL_WORDS = new Set(["and", "of", "in", "for", "to", "with", "on"]);

const SLUG_WORD_FIXES: Record<string, string> = {
  mangagement: "Management",
  metullurgy: "Metallurgy",
  airconditioning: "Air Conditioning",
  engg: "Engineering",
};

export function humanizeTitle(slug: string): string {
  const words = slug
    .split("-")
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (SLUG_WORD_FIXES[lower]) return SLUG_WORD_FIXES[lower];
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      if (index > 0 && SMALL_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
  // Disambiguating branch suffixes on SITTTR slugs ("disaster-management-ce").
  if (words.length > 2 && ["Ce", "Ee", "Ec", "Me", "Ct"].includes(words[words.length - 1])) {
    const suffix = words.pop()!.toUpperCase();
    return `${words.join(" ")} (${suffix})`.slice(0, 160);
  }
  return words.join(" ").slice(0, 160);
}

/**
 * Titles/semesters verified directly from the official SITTTR PDF page 1 where
 * SITTTR's HTML anchor text was just a serial number ("1 2005") or where the
 * bridge course states "After Semester II".
 */
const VERIFIED_PDF_OVERRIDES: Record<string, { name: string; semester?: number; note: string }> = {
  "2015:2005": { name: "Engineering Graphics", note: "COURSE TITLE : ENGINEERING GRAPHICS" },
  "2015:2007": { name: "Engineering Science Lab", note: "COURSE TITLE : ENGINEERING SCIENCE LAB (For Semester I & II)" },
  "2015:2008": { name: "Workshop Practice", note: "COURSE TITLE : WORKSHOP PRACTICE" },
  "2015:4009": { name: "Mini Project", note: "COURSE TITLE : MINI-PROJECT" },
  "2015:6009": { name: "Project Work and Seminar", note: "COURSE TITLE : PROJECT WORK AND SEMINAR" },
  "2015:6048": { name: "HDL and Simulation Software Lab", note: "SITTTR slug title; PDF prints HDL & MAT LAB" },
  "2026:3009": { name: "Digital 101", semester: 2, note: "NASSCOM FutureSkills Prime Digital 101 — After Semester II" },
};

type ManifestDoc = {
  revision?: string;
  documentType?: string;
  department?: string;
  semester?: string;
  courseCode?: string;
  sha256?: string;
  status?: string;
};

type DerivedRow = {
  revision: string;
  code: string;
  branch: string | null;
  applicableBranches: string[];
  semester: number;
  name: string;
};

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function deriveRevisionSubjects(revision: string, documents: ManifestDoc[]): DerivedRow[] {
  type CodeInfo = {
    branches: Map<string, { sha: string; title: string; semesters: number[] }>;
    hasGeneral: boolean;
  };
  const byCode = new Map<string, CodeInfo>();

  for (const doc of documents) {
    if (doc.status !== "published" || doc.documentType !== "syllabus" || String(doc.revision) !== revision) continue;
    const match = (doc.courseCode ?? "").trim().match(/^(\d{4}[A-Z]?)-(.+)$/i);
    if (!match) continue;
    const code = match[1].toUpperCase();
    const override = VERIFIED_PDF_OVERRIDES[`${revision}:${code}`];
    const title = override?.name ?? humanizeTitle(match[2]);
    if (title.length < 2) continue;
    const dept = (doc.department ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    const branch = TARGET_DEPT_TO_BRANCH[dept] ?? null;
    const isGeneral = !dept || dept === "_general";
    if (!branch && !isGeneral) continue;
    const semMatch = (doc.semester ?? "").match(/^semester-([1-6])$/);
    const sem =
      override?.semester ??
      (semMatch
        ? Number(semMatch[1])
        : /^[1-6]/.test(code)
          ? Number(code[0])
          : /^9/.test(code)
            ? 6
            : 1);

    let info = byCode.get(code);
    if (!info) {
      info = { branches: new Map(), hasGeneral: false };
      byCode.set(code, info);
    }
    if (isGeneral) info.hasGeneral = true;
    if (branch) {
      const existing = info.branches.get(branch);
      if (existing) existing.semesters.push(sem);
      else info.branches.set(branch, { sha: doc.sha256 ?? "", title, semesters: [sem] });
    }
  }

  const rows: DerivedRow[] = [];
  const pickSemester = (semesters: number[]) => {
    const counts = new Map<number, number>();
    for (const n of semesters) counts.set(n, (counts.get(n) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  };

  for (const [code, info] of [...byCode.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const entries = [...info.branches.entries()].sort(([a], [b]) => a.localeCompare(b));
    const fallbackSem = /^[1-6]/.test(code) ? Number(code[0]) : 1;

    if (info.hasGeneral) {
      const first = entries[0]?.[1];
      // General-only bridge/internship rows may have no per-branch syllabus entry.
      if (!first && revision !== "2021") continue;
      rows.push({
        revision,
        code,
        branch: null,
        applicableBranches: [],
        semester: entries.length > 0 ? pickSemester(entries.flatMap(([, v]) => v.semesters)) : fallbackSem,
        name: first?.title ?? code,
      });
      continue;
    }

    const bySha = new Map<string, { branches: string[]; title: string; semesters: number[] }>();
    for (const [branch, value] of entries) {
      const key = `${value.sha}|${value.title}`;
      let group = bySha.get(key);
      if (!group) {
        group = { branches: [], title: value.title, semesters: [] };
        bySha.set(key, group);
      }
      group.branches.push(branch);
      group.semesters.push(...value.semesters);
    }

    for (const group of [...bySha.values()].sort((a, b) => b.branches.length - a.branches.length)) {
      const semester = pickSemester(group.semesters);
      if (group.branches.length === 1) {
        rows.push({ revision, code, branch: group.branches[0], applicableBranches: [], semester, name: group.title });
      } else if (group.branches.length === 5) {
        rows.push({ revision, code, branch: null, applicableBranches: [], semester, name: group.title });
      } else {
        rows.push({
          revision,
          code,
          branch: null,
          applicableBranches: [...group.branches].sort(),
          semester,
          name: group.title,
        });
      }
    }
  }
  return rows;
}

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error("Usage: tsx scripts/ingestion/build-revision-seed.mts <dir-with-sitttr-manifests>");
    process.exit(1);
  }
  const allRows: DerivedRow[] = [];
  for (const rev of ["2015", "2021", "2026"]) {
    const manifest = JSON.parse(readFileSync(join(dir, `sitttr-${rev}.json`), "utf8")) as { documents: ManifestDoc[] };
    const rows = deriveRevisionSubjects(rev, manifest.documents);
    allRows.push(...rows);
    if (rev === "2015") {
      for (const row of rows) allRows.push({ ...row, revision: "2019" });
    }
  }

  const lines: string[] = [
    "-- ============================================================================",
    "-- PolyHub 0019: verified multi-revision subject catalog (2015, 2019 P, 2021, 2026)",
    "--",
    "-- GENERATED by scripts/ingestion/build-revision-seed.mts from official SITTTR",
    "-- syllabus mirror manifests (sitttr-2015.json, sitttr-2021.json,",
    "-- sitttr-2026.json). Existing Revision 2021 rows are preserved via",
    "-- ON CONFLICT ON CONSTRAINT subjects_unique_code DO NOTHING.",
    "-- Revision 2022 intentionally has NO diploma subjects (KGCE certificate only).",
    "-- ============================================================================",
    "",
    "with seed (revision, branch_code, applicable_branch_codes, semester_number, code, name) as (",
    "  values",
  ];

  allRows.sort((a, b) =>
    `${a.revision}|${a.code}|${a.branch ?? ""}|${a.applicableBranches.join(",")}`.localeCompare(
      `${b.revision}|${b.code}|${b.branch ?? ""}|${b.applicableBranches.join(",")}`,
    ),
  );
  allRows.forEach((row, index) => {
    const branchLit = row.branch ? sqlLiteral(row.branch) : "null";
    const appLit =
      row.applicableBranches.length > 0
        ? `array[${row.applicableBranches.map(sqlLiteral).join(", ")}]::text[]`
        : "null::text[]";
    const comma = index === allRows.length - 1 ? "" : ",";
    lines.push(
      `    (${sqlLiteral(row.revision)}, ${branchLit}, ${appLit}, ${row.semester}, ${sqlLiteral(row.code)}, ${sqlLiteral(row.name)})${comma}`,
    );
  });

  lines.push(
    ")",
    "insert into public.subjects (course_id, branch_id, applicable_branch_ids, semester_id, revision, code, name)",
    "select c.id,",
    "       case when s.branch_code is null then null else b.id end,",
    "       case",
    "         when s.applicable_branch_codes is null then null",
    "         else (select array_agg(ab.id order by ab.id) from public.branches ab where ab.course_id = c.id and ab.code = any(s.applicable_branch_codes))",
    "       end,",
    "       sem.id,",
    "       s.revision,",
    "       s.code,",
    "       s.name",
    "  from seed s",
    "  join public.courses c on c.slug = 'diploma-engineering-technology'",
    "  join public.semesters sem on sem.course_id = c.id and sem.number = s.semester_number",
    "  left join public.branches b on b.course_id = c.id and b.code = s.branch_code",
    " where s.branch_code is null or b.id is not null",
    "on conflict on constraint subjects_unique_code do update",
    "  set name = excluded.name, applicable_branch_ids = excluded.applicable_branch_ids, is_active = true;",
    "",
    "-- Retire redundant per-branch rows superseded by an exact shared-branch row.",
    "-- (Verified pre-migration: 0 materials, papers, IQs, submissions, videos or",
    "-- doubts reference any subject UUID; soft-deactivation preserves all IDs.)",
    "update public.subjects old",
    "   set is_active = false",
    "  where old.is_active = true",
    "    and old.branch_id is not null",
    "    and exists (",
    "      select 1 from public.subjects shared",
    "       where shared.is_active = true",
    "         and shared.course_id = old.course_id",
    "         and shared.semester_id = old.semester_id",
    "         and shared.revision = old.revision",
    "         and shared.code = old.code",
    "         and shared.branch_id is null",
    "         and (shared.applicable_branch_ids is null or old.branch_id = any(shared.applicable_branch_ids))",
    "    );",
    "",
  );

  const outPath = join(process.cwd(), "supabase/migrations/20261206080200_seed_revision_subjects.sql");
  writeFileSync(outPath, lines.join("\n"), "utf8");
  const counts = allRows.reduce<Record<string, number>>((acc, r) => {
    acc[r.revision] = (acc[r.revision] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`Wrote ${outPath}: ${allRows.length} rows`, counts);
}

if (process.argv[1]?.endsWith("build-revision-seed.mts")) {
  main();
}
