import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDedupKey, parseIngestionSettings, type IngestionCandidate } from "@/lib/ingestion/shared";
import { verifyCandidateDocument } from "@/lib/ingestion/verify";
import {
  BOARD_1001_SUPP_NOV2022,
  BOARD_3021_REG_APR2024,
  BOARD_3132_REG_NOV2023,
  COURSE_ID,
  HANDBOOK_1001,
  HANDBOOK_3132,
  MODEL_4043_SET1,
  SUBJECT_IDS,
  TEST_CATALOG,
  WPTC_TYPO_4141_ACTUALLY_4041,
} from "@/lib/ingestion/testing";

function candidate(overrides: Partial<IngestionCandidate> = {}): IngestionCandidate {
  return {
    source: "nss_pandalam",
    sourceUrl: "https://nsspolytechnic.ac.in/pdf/questions/general/1001(2022-Nov).pdf",
    indexUrl: "https://nsspolytechnic.ac.in/questions.php",
    fileName: "1001(2022-Nov).pdf",
    sourceLabel: "1001 Nov 2022",
    hint: { subjectCode: "1001", materialType: "question_paper" },
    ...overrides,
  };
}

function verify(text: string, c: IngestionCandidate, pageCount = 3) {
  return verifyCandidateDocument({ candidate: c, text, pageCount, catalog: TEST_CATALOG, courseId: COURSE_ID });
}

describe("verifyCandidateDocument — accepted Revision 2021 documents", () => {
  it("accepts a Nov 2022 supplementary common paper with complete paper metadata", () => {
    const res = verify(BOARD_1001_SUPP_NOV2022, candidate());
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.resource.kind, "paper");
    assert.equal(res.resource.subjectId, SUBJECT_IDS["1001"]);
    assert.equal(res.resource.branchId, null);
    assert.equal(res.resource.examType, "supplementary");
    assert.equal(res.resource.examSession, "November 2022");
    assert.equal(res.resource.examYear, 2022);
    assert.equal(res.resource.academicYear, null);
    assert.equal(
      res.resource.dedupKey,
      `paper|${SUBJECT_IDS["1001"]}|2022|november|supplementary|standard`,
    );
    assert.match(res.resource.title, /1001 Communication Skills in English/);
    assert.match(res.resource.description, /NSS Polytechnic, Pandalam/);
  });

  it("accepts branch board papers (singular header) and Rev 2021 handbooks as study_notes", () => {
    const paper = verify(
      BOARD_3021_REG_APR2024,
      candidate({ fileName: "3021.pdf", hint: { subjectCode: "3021", branchCode: "ME", materialType: "question_paper" } }),
    );
    assert.equal(paper.ok, true);
    if (paper.ok) {
      assert.equal(paper.resource.subjectId, SUBJECT_IDS["3021"]);
      assert.equal(paper.resource.examType, "regular");
      assert.equal(paper.resource.examYear, 2024);
    }

    const notes = verify(
      HANDBOOK_3132,
      candidate({
        source: "polypmna_notes",
        sourceUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/0123456789abcdef0123456789abcdef01234567/notes/2021/3132/v1/3132.pdf",
        indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/notes-2021.json?ref=main",
        fileName: "3132-rev2021-notes.pdf",
        hint: { subjectCode: "3132", materialType: "study_notes" },
      }),
    );
    assert.equal(notes.ok, true);
    if (notes.ok) {
      assert.equal(notes.resource.kind, "material");
      assert.equal(notes.resource.materialType, "study_notes");
      assert.equal(notes.resource.dedupKey, `material|${SUBJECT_IDS["3132"]}|study_notes|full`);
    }

    const handbookWithQpToc = verify(
      HANDBOOK_1001,
      candidate({
        source: "polypmna_notes",
        sourceUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/0123456789abcdef0123456789abcdef01234567/notes/2021/1001/v1/1001.pdf",
        fileName: "1001-rev2021-notes.pdf",
        hint: { subjectCode: "1001", materialType: "study_notes" },
      }),
    );
    assert.equal(handbookWithQpToc.ok, true);
    if (handbookWithQpToc.ok) assert.equal(handbookWithQpToc.resource.kind, "material");
  });

  it("accepts model papers with examYear=2021 and set-aware dedup keys", () => {
    const res = verify(
      MODEL_4043_SET1,
      candidate({ fileName: "4043-Model_Question.pdf", hint: { subjectCode: "4043", branchCode: "EC", examType: "model" } }),
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.resource.examType, "model");
    assert.equal(res.resource.examSession, "Model Question Paper");
    assert.equal(res.resource.examYear, 2021);
    assert.equal(res.resource.dedupKey, `model|${SUBJECT_IDS["4043"]}|set-1`);
  });

  it("corrects WPTC filename typo 4141 -> 4041 only on an exact first-page title match", () => {
    const res = verify(
      WPTC_TYPO_4141_ACTUALLY_4041,
      candidate({
        source: "wptc_kayamkulam",
        sourceUrl: "https://wptckylm.org/QP/Apr2024/TED(21)41414141.pdf",
        indexUrl: "https://wptckylm.org/PrintQues.php?ex=Apr2024",
        fileName: "TED(21)41414141.pdf",
        hint: { subjectCode: "4141", materialType: "question_paper", sessionMonth: "April", sessionYear: 2024 },
      }),
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.resource.subjectCode, "4041");
    assert.ok(res.resource.reasons.some((r) => r.includes("corrected to 4041")));
  });

  it("takes exam session from verified WPTC listing when header omits the month", () => {
    const res = verify(
      "DIPLOMA EXAMINATION IN ENGINEERING\n3132 - PROGRAMMING IN C\nTED (21) Revision 2021\nMaximum Marks : 75 Time : 3 Hours\nM1.01 PART A",
      candidate({
        source: "wptc_kayamkulam",
        sourceUrl: "https://wptckylm.org/QP/Nov2023/TED(21)3132.pdf",
        indexUrl: "https://wptckylm.org/PrintQues.php?ex=Nov2023",
        fileName: "TED(21)3132.pdf",
        hint: { subjectCode: "3132", materialType: "question_paper", examType: "regular", sessionMonth: "November", sessionYear: 2023 },
      }),
    );
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.resource.examSession, "November 2023");
  });
});

describe("verifyCandidateDocument — quarantine guards", () => {
  it("quarantines scanned/empty text", () => {
    const res = verify("1001 3021", candidate());
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "no_extractable_text");
  });

  it("quarantines Revision 2015 / TED(15) and Revision 2026 documents", () => {
    const rev15 = verify(BOARD_3132_REG_NOV2023.replace("Revision 2021", "Revision 2015"), candidate({ fileName: "3132.pdf" }));
    assert.equal(rev15.ok, false);
    if (!rev15.ok) assert.equal(rev15.code, "wrong_revision");

    const rev26 = verify(
      HANDBOOK_1001.replace("COMMUNICATION SKILLS IN ENGLISH", "ENGLISH FOR TECHNICAL COMMUNICATION").replace("Revision 2021", "Revision 2026"),
      candidate({ source: "polypmna_notes", fileName: "1001.pdf", hint: { subjectCode: "1001" } }),
    );
    assert.equal(rev26.ok, false);
    if (!rev26.ok) assert.equal(rev26.code, "wrong_revision");

    const rev26TitleOnly = verify(
      "DIPLOMA EXAMINATION IN ENGINEERING - NOVEMBER 2024\n1001 - ENGLISH FOR TECHNICAL COMMUNICATION\nMaximum Marks : 75 M1.01",
      candidate(),
    );
    assert.equal(rev26TitleOnly.ok, false);
    if (!rev26TitleOnly.ok) assert.equal(rev26TitleOnly.code, "wrong_revision");
  });

  it("quarantines pre-November-2021 sittings even if they claim Revision 2021", () => {
    const res = verify(
      BOARD_1001_SUPP_NOV2022.replace("NOVEMBER 2022", "APRIL 2021"),
      candidate({ fileName: "1001-Apr2021.pdf" }),
    );
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "wrong_revision");
  });

  it("quarantines cross-subject content (code 1001 but Programming in C header)", () => {
    const res = verify(BOARD_3132_REG_NOV2023.replace("3132", "1001"), candidate());
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "subject_mismatch");
  });

  it("quarantines branch-ambiguous shared codes and unknown subjects", () => {
    const amb = verify(
      "DIPLOMA EXAMINATION IN ENGINEERING - APRIL 2024\n2021 - ENGINEERING MECHANICS\nTED (21) Revision 2021\nMaximum Marks : 75 M1.01",
      candidate({ fileName: "2021.pdf", hint: { subjectCode: "2021" } }),
    );
    assert.equal(amb.ok, false);
    if (!amb.ok) assert.equal(amb.code, "branch_ambiguous");

    const wrongHint = verify(
      BOARD_3132_REG_NOV2023.replace(/3132/g, "9999"),
      candidate({ fileName: "9999.pdf", hint: { subjectCode: "9999" } }),
    );
    assert.equal(wrongHint.ok, false);
    if (!wrongHint.ok) assert.equal(wrongHint.code, "subject_mismatch");

    const unknown = verify(
      "DIPLOMA EXAMINATION IN ENGINEERING - NOVEMBER 2023\n9999 - QUANTUM HOLOGRAPHY\nRevision 2021\nMaximum Marks : 75 Time : 3 Hours M1.01",
      candidate({ fileName: "9999.pdf", hint: { subjectCode: "9999" } }),
    );
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.code, "subject_not_in_catalog");
  });

  it("quarantines papers with no Revision 2021 evidence or missing session", () => {
    const noRev = verify(
      "DIPLOMA EXAMINATION IN ENGINEERING - NOVEMBER 2023\n3132 - PROGRAMMING IN C\nMaximum Marks : 60 Time : 3 Hours",
      candidate({ fileName: "3132.pdf", hint: { subjectCode: "3132" } }),
    );
    assert.equal(noRev.ok, false);
    if (!noRev.ok) assert.equal(noRev.code, "wrong_revision");

    const noSession = verify(
      "REVISION 2021\n3132 - PROGRAMMING IN C\nTED (21)\nMaximum Marks : 75 M1.01",
      candidate({ fileName: "3132.pdf", hint: { subjectCode: "3132", examType: "regular" } }),
    );
    assert.equal(noSession.ok, false);
    if (!noSession.ok) assert.equal(noSession.code, "missing_exam_session");
  });
});

describe("buildDedupKey + parseIngestionSettings", () => {
  it("distinguishes regular, supplementary, hearing-impaired, model sets and modules", () => {
    const base = { kind: "paper" as const, subjectId: "S", materialType: "question_paper", examYear: 2024 };
    assert.equal(buildDedupKey({ ...base, examType: "regular", examSession: "April 2024" }), "paper|S|2024|april|regular|standard");
    assert.equal(
      buildDedupKey({ ...base, examType: "supplementary", examSession: "April 2024" }),
      "paper|S|2024|april|supplementary|standard",
    );
    assert.equal(
      buildDedupKey({ ...base, examType: "regular", examSession: "April 2024", text: "For Hearing Impaired candidates" }),
      "paper|S|2024|april|regular|hi",
    );
    assert.equal(buildDedupKey({ ...base, examType: "model", fileName: "x.pdf", text: "Set 1 and Set 2" }), "model|S|combined");
    assert.equal(
      buildDedupKey({ kind: "material", subjectId: "S", materialType: "study_notes", text: "Module 3: Arrays" }),
      "material|S|study_notes|module-3",
    );
  });

  it("parses app_settings defensively with clamped values", () => {
    assert.deepEqual(parseIngestionSettings(null), {
      enabled: true,
      mode: "auto_publish",
      cooldownMinutes: 60,
      batchSize: 4,
    });
    assert.deepEqual(
      parseIngestionSettings([
        { key: "ingestion.enabled", value: false },
        { key: "ingestion.mode", value: "review" },
        { key: "ingestion.cooldown_minutes", value: 99999 },
        { key: "ingestion.batch_size", value: 99 },
      ]),
      { enabled: false, mode: "review", cooldownMinutes: 1440, batchSize: 8 },
    );
  });
});
