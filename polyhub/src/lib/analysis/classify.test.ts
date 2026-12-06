import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalMonth,
  classifyDocument,
  extractExamSessionFromText,
  hasBoardExamHeader,
  normalizeText,
} from "@/lib/analysis/classify";
import { extractPdfText } from "@/lib/analysis/extract-text";
import {
  BOARD_1001_SUPP_NOV2022,
  BOARD_3021_REG_APR2024,
  COURSE_ID,
  HANDBOOK_1001,
  SUBJECT_IDS,
  TEST_CATALOG,
  makePdf,
} from "@/lib/ingestion/testing";

describe("extractPdfText (pdfjs lifecycle + detachment safety)", () => {
  it("extracts real pdf-lib text, preserves caller buffer, and supports repeated reads", async () => {
    const bytes = await makePdf(["Page one: Revision 2021 Programming in C", "Page two: Arrays and Pointers"]);
    const original = bytes.slice();
    const first = await extractPdfText(bytes);
    const second = await extractPdfText(bytes);
    assert.equal(first.pageCount, 2);
    assert.match(first.text, /Programming in C/);
    assert.equal(second.text, first.text);
    assert.deepEqual(bytes, original, "pdfjs must not detach or mutate the caller's buffer");
  });

  it("caps pages and characters and reports truncation", async () => {
    const bytes = await makePdf(["A".repeat(200), "B".repeat(200), "C".repeat(200)]);
    const result = await extractPdfText(bytes, { maxPages: 2, maxCharacters: 100 });
    assert.equal(result.pageCount, 3);
    assert.equal(result.truncated, true);
    assert.ok(result.text.length <= 100);
  });

  it("rejects malformed bytes cleanly without hanging", async () => {
    await assert.rejects(() => extractPdfText(new TextEncoder().encode("%PDF-1.4\nbroken")));
  });
});

describe("classify helpers", () => {
  it("normalises months, headers and scheme-masked exam sessions", () => {
    assert.equal(canonicalMonth("Sept"), "September");
    assert.equal(canonicalMonth("NOV"), "November");
    assert.equal(canonicalMonth("xyz"), null);
    assert.equal(normalizeText("  TED(21)  —  3021! "), "ted 21 3021");
    assert.equal(hasBoardExamHeader("Diploma Examination in Engineering - Regular"), true);
    assert.deepEqual(extractExamSessionFromText("NOVEMBER 2022 (SUPPLEMENTARY) Revision 2021"), {
      month: "November",
      year: 2022,
    });
    assert.equal(
      extractExamSessionFromText("1001 (Revision 2021) Maximum Marks : 75"),
      null,
      "2021 scheme year must never be mistaken for a sitting",
    );
    assert.deepEqual(extractExamSessionFromText("1001(2022-Nov).pdf"), { month: "November", year: 2022 });
  });
});

describe("classifyDocument", () => {
  it("classifies a supplementary board paper with subject, semester and examType", () => {
    const s = classifyDocument({
      text: BOARD_1001_SUPP_NOV2022,
      fileName: "1001(2022-Nov).pdf",
      catalog: TEST_CATALOG,
      courseId: COURSE_ID,
    });
    assert.equal(s.subjectId, SUBJECT_IDS["1001"]);
    assert.equal(s.branchId, null);
    assert.equal(s.materialType, "question_paper");
    assert.equal(s.examType, "supplementary");
    assert.equal(s.examYear, 2022);
    assert.match(s.examSession ?? "", /November 2022/);
  });

  it("stems singular/plural board headers (STRENGTH OF MATERIAL -> Strength of Materials)", () => {
    const s = classifyDocument({
      text: BOARD_3021_REG_APR2024,
      fileName: "3021.pdf",
      catalog: TEST_CATALOG,
      courseId: COURSE_ID,
    });
    assert.equal(s.subjectId, SUBJECT_IDS["3021"]);
    assert.equal(s.examType, "regular");
    assert.ok(s.confidence >= 0.7);
  });

  it("keeps a diploma handbook as study_notes even when its TOC lists Model Question Paper / Answer Key", () => {
    const s = classifyDocument({
      text: HANDBOOK_1001,
      fileName: "1001.pdf",
      catalog: TEST_CATALOG,
      courseId: COURSE_ID,
      hint: { subjectCode: "1001", materialType: "study_notes" },
    });
    assert.equal(s.materialType, "study_notes");
    assert.equal(s.examType, null);
    assert.equal(s.subjectId, SUBJECT_IDS["1001"]);
  });

  it("flags shared course codes as branch-ambiguous without a hint and resolves with a branch hint", () => {
    const text = `DIPLOMA EXAMINATION IN ENGINEERING - APRIL 2024\n2021 - ENGINEERING MECHANICS\nTED (21) Revision 2021\nMaximum Marks : 75 M1.01`;
    const ambiguous = classifyDocument({ text, fileName: "2021.pdf", catalog: TEST_CATALOG, courseId: COURSE_ID });
    assert.equal(ambiguous.branchAmbiguous, true);
    assert.equal(ambiguous.candidateBranchIds.length, 2);

    const resolved = classifyDocument({
      text,
      fileName: "2021.pdf",
      catalog: TEST_CATALOG,
      courseId: COURSE_ID,
      hint: { branchCode: "ME", subjectCode: "2021" },
    });
    assert.equal(resolved.branchAmbiguous, false);
    assert.equal(resolved.subjectId, SUBJECT_IDS["2021_ME"]);
  });
});
