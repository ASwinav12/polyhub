import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  POLY_PMNA_COMMITS_URL,
  VERIFIED_MANIFEST_FALLBACK_COMMITS,
  polyPmnaRawManifestUrl,
  toSafeIngestionUrl,
} from "@/lib/ingestion/config";
import {
  IngestionSourceError,
  parseNssQuestions,
  parsePolyPmnaManifest,
  parseSitttrManifest,
  parseWptcIndex,
  parseWptcSubpage,
  resolvePolyPmnaManifestCommit,
} from "@/lib/ingestion/sources";
import { BRANCH_IDS, COURSE_ID, SEM_IDS, TEST_CATALOG } from "@/lib/ingestion/testing";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const PDF_REPO_SHA = "df3ab97e170997b2e4295f9e5f0b1c01f73b5945";

describe("toSafeIngestionUrl allowlist", () => {
  it("accepts allowlisted hosts and rejects traversal, encoded separators, ports, creds and off-domain hosts", () => {
    assert.ok(toSafeIngestionUrl("/pdf/questions/general/1001(2022-Nov).pdf", "https://nsspolytechnic.ac.in/questions.php"));
    assert.equal(toSafeIngestionUrl("/pdf/questions/../../secret.pdf", "https://nsspolytechnic.ac.in/questions.php"), null);
    assert.equal(toSafeIngestionUrl("/pdf/questions/%2e%2e/secret.pdf", "https://nsspolytechnic.ac.in/questions.php"), null);
    assert.equal(toSafeIngestionUrl("/pdf/questions/a%2fb.pdf", "https://nsspolytechnic.ac.in/questions.php"), null);
    assert.equal(toSafeIngestionUrl("https://nsspolytechnic.ac.in:8443/pdf/questions/a.pdf"), null);
    assert.equal(toSafeIngestionUrl("https://user:pw@nsspolytechnic.ac.in/pdf/questions/a.pdf"), null);
    assert.equal(toSafeIngestionUrl("https://nsspolytechnic.ac.in.evil.com/pdf/questions/a.pdf"), null);
    assert.equal(toSafeIngestionUrl("https://127.0.0.1/pdf/questions/a.pdf"), null);
    assert.equal(toSafeIngestionUrl("javascript:alert(1)"), null);
    assert.equal(
      toSafeIngestionUrl(`https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/main/notes/2021/1001/v1/1001.pdf`),
      null,
      "unpinned branch ref must be rejected",
    );
    assert.ok(
      toSafeIngestionUrl(`https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/${SHA}/notes/2021/1001/v1/1001.pdf`),
    );
  });

  it("allows only the exact POLY PMNA manifest-commit lookup query on api.github.com", () => {
    assert.equal(toSafeIngestionUrl(POLY_PMNA_COMMITS_URL, undefined, "polypmna_notes"), POLY_PMNA_COMMITS_URL);
    assert.equal(
      toSafeIngestionUrl(
        "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/commits?path=other.json&sha=main&per_page=1",
      ),
      null,
    );
    assert.equal(
      toSafeIngestionUrl(`${POLY_PMNA_COMMITS_URL}&per_page=100`),
      null,
    );
    assert.equal(toSafeIngestionUrl("https://api.github.com/repos/nandurpm/other-repo/commits?path=manifests/notes-2021.json&sha=main&per_page=1"), null);
  });
});

describe("parseNssQuestions", () => {
  it("maps department folders to branches, extracts codes/sessions and skips off-domain links", () => {
    const links = Array.from({ length: 85 }, (_, i) => {
      const code = 3000 + i;
      return `<a href="/pdf/questions/mechanical/${code}.pdf">${code} Strength of Materials</a>`;
    }).join("\n");
    const html = `<html><body>
      <a href="/pdf/questions/general/1001(2022-Nov).pdf">1001 Nov 2022</a>
      <a href="/pdf/questions/electronics/4043-Model_Question.pdf">4043 Model</a>
      <a href="https://drive.google.com/file/d/x/view.pdf">Drive</a>
      <a href="https://evil.example/pdf/questions/x.pdf">Evil</a>
      ${links}
    </body></html>`;
    const parsed = parseNssQuestions(html);
    const general = parsed.candidates.find((c) => c.fileName.startsWith("1001"))!;
    assert.equal(general.hint.branchCode, null);
    assert.equal(general.hint.subjectCode, "1001");
    assert.equal(general.hint.sessionMonth, "November");
    assert.equal(general.hint.sessionYear, 2022);

    const model = parsed.candidates.find((c) => c.fileName.startsWith("4043"))!;
    assert.equal(model.hint.branchCode, "EC");
    assert.equal(model.hint.examType, "model");

    const mech = parsed.candidates.find((c) => c.fileName === "3001.pdf")!;
    assert.equal(mech.hint.branchCode, "ME");
    assert.equal(parsed.skippedOffDomain, 2);
  });

  it("circuit-breaks when a redesigned/blocked page yields fewer than 80 PDFs", () => {
    assert.throws(
      () => parseNssQuestions(`<html><body><a href="/pdf/questions/general/1001.pdf">1001</a></body></html>`),
      (err: unknown) => err instanceof IngestionSourceError && err.code === "layout_changed",
    );
  });
});

describe("parseWptcIndex + parseWptcSubpage", () => {
  it("follows individual Scheme 2021 sittings, skips All- aggregates and Rev 2015", () => {
    const html = `<html><body>
      <a href="PrintQues.php?ex=Apr2024">April 2024</a>
      <a href="PrintQues.php?ex=Nov2023">November 2023</a>
      <a href="frmprevQuestions.php?selExam=Apr2023-Rev.2021">April 2023 Rev 2021</a>
      <a href="frmprevQuestions.php?selExam=All-Rev.2021">All Rev 2021</a>
      <a href="frmprevQuestions.php?selExam=Apr2019-Rev.2015">April 2019 Rev 2015</a>
    </body></html>`;
    const parsed = parseWptcIndex(html);
    assert.equal(parsed.subpageUrls.length, 3);
    assert.ok(!parsed.subpageUrls.some((u) => u.includes("All-")));
    assert.equal(parsed.skippedWrongRevision, 1);
  });

  it("parses Rev 2021 rows, inherits ?ex= session, and skips TED(15) + Google Drive", () => {
    const html = `<html><body><table>
      <tr><td>1</td><td>4041</td><td>Microcontroller and Applications (C-4041)</td><td>2021</td><td><a href="/QP/Apr2024/TED(21)41414141.pdf">View</a></td></tr>
      <tr><td>2</td><td>3021</td><td>Strength of Materials (C-3021)</td><td>TED(15)</td><td><a href="/QP/Apr2024/TED(15)3021.pdf">View</a></td></tr>
      <tr><td>3</td><td>3132</td><td>Programming in C (C-3132)</td><td>2021</td><td><a href="https://drive.google.com/file/d/abc/view">Drive</a></td></tr>
    </table></body></html>`;
    const parsed = parseWptcSubpage(html, "https://wptckylm.org/PrintQues.php?ex=Apr2024");
    assert.equal(parsed.candidates.length, 1);
    assert.equal(parsed.candidates[0].hint.sessionMonth, "April");
    assert.equal(parsed.candidates[0].hint.sessionYear, 2024);
    assert.equal(parsed.candidates[0].hint.subjectCode, "4141"); // preserved hint; verify.ts corrects from PDF content
    assert.equal(parsed.skippedWrongRevision, 1);
    assert.equal(parsed.skippedOffDomain, 1);
  });
});

describe("parsePolyPmnaManifest", () => {
  const hash = "a".repeat(64);
  const makeEntry = (code: string, overrides: Record<string, unknown> = {}) => ({
    code,
    title: `${code} Revision 2021 Notes`,
    revision: "2021",
    status: "published",
    pdfUrl: `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/main/notes/2021/${code}/v1/${code}.pdf`,
    bytes: 250_000,
    sha256: hash,
    ...overrides,
  });

  it("pins every PDF to the resolved PDF-repo commit (never website sourceCommit) and drops invalid entries", () => {
    const subjects = Array.from({ length: 42 }, (_, i) => makeEntry(String(1000 + i)));
    subjects.push(makeEntry("2015", { revision: "2015" }));
    subjects.push(makeEntry("HUGE", { bytes: 11 * 1024 * 1024 }));
    subjects.push(makeEntry("NOHASH", { sha256: undefined }));
    subjects.push(makeEntry("EXT", { pdfUrl: "https://evil.com/x.pdf" }));
    const parsed = parsePolyPmnaManifest(
      { revision: "2021", sourceCommit: SHA, subjects },
      new Set(subjects.map((s) => s.code)),
      undefined,
      PDF_REPO_SHA,
    );
    assert.equal(parsed.candidates.length, 42);
    assert.equal(parsed.skippedWrongRevision, 1);
    assert.equal(parsed.skippedOffDomain, 3);
    for (const c of parsed.candidates) {
      assert.ok(c.sourceUrl.includes(`/${PDF_REPO_SHA}/notes/2021/`));
      assert.ok(!c.sourceUrl.includes(`/${SHA}/`), "website sourceCommit does not exist in the PDF repo");
      assert.equal(c.expectedSha256, hash);
    }
  });

  it("rejects manifests without a valid PDF-repo commit pin", () => {
    assert.throws(
      () => parsePolyPmnaManifest({ revision: "2021", sourceCommit: SHA, subjects: [] }, new Set(["1001"])),
      (err: unknown) => err instanceof IngestionSourceError && err.code === "invalid_manifest",
    );
    assert.throws(
      () => parsePolyPmnaManifest({ revision: "2021", sourceCommit: "main", subjects: [] }, new Set(["1001"]), undefined, PDF_REPO_SHA),
      (err: unknown) => err instanceof IngestionSourceError && err.code === "invalid_manifest",
    );
  });
});

describe("resolvePolyPmnaManifestCommit", () => {
  it("extracts the latest manifest commit SHA from the GitHub Commits API", () => {
    assert.equal(resolvePolyPmnaManifestCommit([{ sha: PDF_REPO_SHA.toUpperCase() }]), PDF_REPO_SHA);
  });

  it("rejects empty, non-array or non-SHA responses", () => {
    for (const bad of [[], {}, [{ sha: "main" }], null]) {
      assert.throws(
        () => resolvePolyPmnaManifestCommit(bad),
        (err: unknown) => err instanceof IngestionSourceError && err.code === "invalid_manifest",
      );
    }
  });
});

describe("parseSitttrManifest — department aliases and shared scopes", () => {
  const doc = (courseCode: string, department: string | null, sha: string) => ({
    revision: "2015",
    status: "published",
    documentType: "syllabus",
    courseCode,
    department,
    bytes: 120_000,
    sha256: sha,
    pdfUrl: `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/main/sitttr/revision-2015/syllabus/general/${courseCode}.pdf`,
    sourceUrl: `https://sitttrkerala.ac.in/${courseCode}.pdf`,
  });

  it("maps SITTTR 'Electrical Electronics Engineering' (no '&') to EE", () => {
    const parsed = parseSitttrManifest(
      {
        revision: "2015",
        documents: [doc("3033-fundamentals-of-ac-systems", "Electrical Electronics Engineering", "b".repeat(64))],
      },
      "2015",
      {
        catalog: {
          ...TEST_CATALOG,
          subjects: [
            {
              id: "sub-3033",
              code: "3033",
              name: "Fundamentals of AC Systems",
              course_id: COURSE_ID,
              branch_id: BRANCH_IDS.EE,
              semester_id: SEM_IDS[3],
              revision: "2015",
            },
          ],
        },
        courseId: COURSE_ID,
        targetBranchCodes: new Set(["CT", "CE", "ME", "EC", "EE"]),
        pdfRepoCommit: SHA,
        indexUrl: "https://api.github.com/x",
        minExpectedCandidates: 1,
      },
    );
    assert.equal(parsed.candidates.length, 1);
    assert.equal(parsed.candidates[0].hint.branchCode, "EE");
    assert.equal(parsed.candidates[0].hint.branchCodes, null);
  });

  it("distinguishes CE-only 4009 from [EC, EE] shared 4009 and never treats scoped rows as COMMON", () => {
    const parsed = parseSitttrManifest(
      {
        revision: "2015",
        documents: [
          doc("4009-c-4009", "Civil Engineering", "c".repeat(64)),
          doc("4009-mini-project", "Electronics and Communication Engineering", "d".repeat(64)),
          doc("4009-mini-project", "Electrical Electronics Engineering", "d".repeat(64)),
        ],
      },
      "2015",
      {
        catalog: {
          ...TEST_CATALOG,
          subjects: [
            {
              id: "sub-4009-ce",
              code: "4009",
              name: "Survey Lab II",
              course_id: COURSE_ID,
              branch_id: BRANCH_IDS.CE,
              semester_id: SEM_IDS[4],
              revision: "2015",
            },
            {
              id: "sub-4009-shared",
              code: "4009",
              name: "Mini Project",
              course_id: COURSE_ID,
              branch_id: null,
              applicable_branch_ids: [BRANCH_IDS.EC, BRANCH_IDS.EE],
              semester_id: SEM_IDS[4],
              revision: "2015",
            },
          ],
        },
        courseId: COURSE_ID,
        targetBranchCodes: new Set(["CT", "CE", "ME", "EC", "EE"]),
        pdfRepoCommit: SHA,
        indexUrl: "https://api.github.com/x",
        minExpectedCandidates: 1,
      },
    );
    assert.equal(parsed.candidates.length, 2);
    const ce = parsed.candidates.find((c) => c.expectedSha256 === "c".repeat(64))!;
    const shared = parsed.candidates.find((c) => c.expectedSha256 === "d".repeat(64))!;
    assert.equal(ce.hint.branchCode, "CE");
    assert.equal(shared.hint.branchCode, null);
    assert.deepEqual([...(shared.hint.branchCodes ?? [])].sort(), ["EC", "EE"]);
  });

  it("classifies SITTTR model question papers as important_questions (examType model)", () => {
    const parsed = parseSitttrManifest(
      {
        revision: "2021",
        documents: [
          {
            revision: "2021",
            status: "published",
            documentType: "model-question-paper",
            courseCode: "3021",
            department: "Mechanical Engineering",
            bytes: 120_000,
            sha256: "e".repeat(64),
            pdfUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/main/sitttr/revision-2021/model-question-papers/mechanical/3021.pdf",
            sourceUrl: "https://sitttrkerala.ac.in/3021.pdf",
          },
        ],
      },
      "2021",
      {
        catalog: {
          ...TEST_CATALOG,
          subjects: [
            {
              id: "sub-3021",
              code: "3021",
              name: "Strength of Materials",
              course_id: COURSE_ID,
              branch_id: BRANCH_IDS.ME,
              semester_id: SEM_IDS[3],
              revision: "2021",
            },
          ],
        },
        courseId: COURSE_ID,
        targetBranchCodes: new Set(["ME"]),
        pdfRepoCommit: SHA,
        indexUrl: "https://api.github.com/x",
        minExpectedCandidates: 1,
      },
    );
    assert.equal(parsed.candidates.length, 1);
    assert.equal(parsed.candidates[0].hint.materialType, "important_questions");
    assert.equal(parsed.candidates[0].hint.examType, "model");
  });
});

describe("pinned raw manifest URLs + fallback commit pins", () => {
  it("allowlists commit-pinned raw manifest JSON and rejects branch refs / unknown manifests", () => {
    const sha = VERIFIED_MANIFEST_FALLBACK_COMMITS["manifests/sitttr-2021.json"];
    const url = polyPmnaRawManifestUrl("manifests/sitttr-2021.json", sha);
    assert.equal(url, `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/${sha}/manifests/sitttr-2021.json`);
    assert.equal(toSafeIngestionUrl(url, undefined, "sitttr_official"), url);
    assert.equal(
      toSafeIngestionUrl(
        "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/main/manifests/sitttr-2021.json",
        undefined,
        "sitttr_official",
      ),
      null,
    );
    assert.equal(
      toSafeIngestionUrl(
        `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/${sha}/manifests/sitttr-2010.json`,
        undefined,
        "sitttr_official",
      ),
      null,
    );
    assert.throws(() => polyPmnaRawManifestUrl("manifests/evil.json", sha));
    assert.throws(() => polyPmnaRawManifestUrl("manifests/notes-2021.json", "main"));
    for (const pin of Object.values(VERIFIED_MANIFEST_FALLBACK_COMMITS)) {
      assert.match(pin, /^[a-f0-9]{40}$/);
    }
  });
});
