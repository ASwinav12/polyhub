/**
 * Test-only fixtures for the ingestion pipeline. Uses real Revision 2021
 * subject/branch/semester UUIDs from the PolyHub catalog and generates real
 * text PDFs via pdf-lib so pdfjs-dist extraction is exercised end to end.
 * Never imported by application code.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { CatalogLite } from "@/lib/analysis/classify";

export const COURSE_ID = "b2f18ceb-cd78-41a0-a6d4-cd626a527808";

export const BRANCH_IDS = {
  CT: "0b253f54-da1b-4ba7-82ff-07e762d97dcd",
  ME: "dae6fe97-f216-47ce-9423-02544fc493c3",
  EE: "98633274-c950-4d07-8c2f-0b918362828c",
  EC: "c3ed6b55-ac0f-4c44-b8af-e7619f9b4d53",
  CE: "5df27c5c-9bcd-4873-a184-33371a2d2b70",
} as const;

export const SEM_IDS: Record<number, string> = {
  1: "ece02015-11b5-4d58-ad58-17e6c242883b",
  2: "6f9f0239-1ab9-408e-a7c8-2d8cb7af73c6",
  3: "ff04accb-edef-43e8-94ae-82b8e985353d",
  4: "c7d6184b-b5c3-4c08-b2c5-748a43c600dd",
  5: "a5a5a5a5-1111-4111-8111-111111111111",
  6: "a6a6a6a6-2222-4222-8222-222222222222",
};

export const SUBJECT_IDS = {
  "1001": "500ede6f-fcfb-4887-b152-60bedee560d0",
  "2021_CE": "4e434d42-4d5d-482b-999e-2671c4dbf8e4",
  "2021_ME": "5386d975-867b-4c4e-bdf9-f2d14ced2998",
  "3021": "741f4e0e-ab44-42a7-adb4-dc2621ed9935",
  "3132": "d7899706-7c26-4fc3-af99-0ba9e69d87e9",
  "4041": "c788e173-69ff-4afb-b3a9-42e7e346d3c6",
  "4043": "1490b32f-d890-4df4-9753-adccdd3c5913",
  "4133": "37dd1af7-209e-4187-9348-8f09bf34ca1c",
  "4141": "99999999-4141-4141-8141-414141414141",
} as const;

export const TEST_CATALOG: CatalogLite = {
  courses: [{ id: COURSE_ID, name: "Diploma in Engineering & Technology", slug: "diploma-engineering-technology" }],
  branches: [
    { id: BRANCH_IDS.CT, name: "Computer Engineering", code: "CT", course_id: COURSE_ID },
    { id: BRANCH_IDS.ME, name: "Mechanical Engineering", code: "ME", course_id: COURSE_ID },
    { id: BRANCH_IDS.EE, name: "Electrical & Electronics Engineering", code: "EE", course_id: COURSE_ID },
    { id: BRANCH_IDS.EC, name: "Electronics & Communication Engineering", code: "EC", course_id: COURSE_ID },
    { id: BRANCH_IDS.CE, name: "Civil Engineering", code: "CE", course_id: COURSE_ID },
  ],
  semesters: Object.entries(SEM_IDS).map(([n, id]) => ({ id, number: Number(n), course_id: COURSE_ID })),
  subjects: [
    { id: SUBJECT_IDS["1001"], code: "1001", name: "Communication Skills in English", course_id: COURSE_ID, branch_id: null, semester_id: SEM_IDS[1] },
    { id: SUBJECT_IDS["2021_CE"], code: "2021", name: "Engineering Mechanics", course_id: COURSE_ID, branch_id: BRANCH_IDS.CE, semester_id: SEM_IDS[2] },
    { id: SUBJECT_IDS["2021_ME"], code: "2021", name: "Engineering Mechanics", course_id: COURSE_ID, branch_id: BRANCH_IDS.ME, semester_id: SEM_IDS[2] },
    { id: SUBJECT_IDS["3021"], code: "3021", name: "Strength of Materials", course_id: COURSE_ID, branch_id: BRANCH_IDS.ME, semester_id: SEM_IDS[3] },
    { id: SUBJECT_IDS["3132"], code: "3132", name: "Programming in C", course_id: COURSE_ID, branch_id: BRANCH_IDS.CT, semester_id: SEM_IDS[3] },
    { id: SUBJECT_IDS["4041"], code: "4041", name: "Microcontroller and Applications", course_id: COURSE_ID, branch_id: BRANCH_IDS.EC, semester_id: SEM_IDS[4] },
    { id: SUBJECT_IDS["4043"], code: "4043", name: "Linear Integrated Circuits", course_id: COURSE_ID, branch_id: BRANCH_IDS.EC, semester_id: SEM_IDS[4] },
    { id: SUBJECT_IDS["4133"], code: "4133", name: "Data Structures", course_id: COURSE_ID, branch_id: BRANCH_IDS.CT, semester_id: SEM_IDS[4] },
    { id: SUBJECT_IDS["4141"], code: "4141", name: "Communication Systems", course_id: COURSE_ID, branch_id: BRANCH_IDS.EC, semester_id: SEM_IDS[4] },
  ],
};

export async function makePdf(pages: string[] | string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const list = Array.isArray(pages) ? pages : [pages];
  for (const content of list) {
    const page = doc.addPage([595, 842]);
    const lines = content.split("\n");
    let y = 800;
    lines.forEach((line, index) => {
      page.drawText(line.replace(/[—–]/g, "-"), {
        x: 40,
        y,
        size: index === 0 ? 12 : 10,
        font: index === 0 ? bold : font,
      });
      y -= 16;
    });
  }
  return new Uint8Array(await doc.save());
}

export const BOARD_1001_SUPP_NOV2022 = `STATE BOARD OF TECHNICAL EDUCATION, KERALA
DIPLOMA EXAMINATION IN ENGINEERING / TECHNOLOGY / COMMERCIAL PRACTICE
NOVEMBER 2022 (SUPPLEMENTARY)
1001 - COMMUNICATION SKILLS IN ENGLISH
(Revision 2021)
Maximum Marks : 75 Time : 3 Hours
PART A (Answer all questions) M1.01 M1.02
1. Read the passage and answer the questions that follow.`;

export const BOARD_3021_REG_APR2024 = `TED (21) - 3021 (Revision 2021)
Reg. No. ____________
DIPLOMA EXAMINATION IN ENGINEERING - REGULAR, APRIL 2024
STRENGTH OF MATERIAL
3021
Maximum Marks : 75 Time : 3 Hours
M1.01 PART A Answer all questions in one or two sentences.`;

export const BOARD_3132_REG_NOV2023 = `DIPLOMA EXAMINATION IN ENGINEERING / TECHNOLOGY - NOVEMBER 2023
3132 - PROGRAMMING IN C
TED (21) (Revision 2021)
Maximum Marks : 75 Time : 3 Hours
M1.01 PART A Answer all questions.`;

export const MODEL_4043_SET1 = `REVISION 2021
MODEL QUESTION PAPER - SET 1
4043 - LINEAR INTEGRATED CIRCUITS
SEMESTER IV - ELECTRONICS AND COMMUNICATION ENGINEERING
Maximum Marks : 75 Time : 3 Hours
PART A M1.01 Answer all questions.`;

export const HANDBOOK_1001 = `SEMESTER I DIPLOMA HANDBOOK
COMMUNICATION SKILLS IN ENGLISH
Course Code : 1001 Revision 2021
Module 1 : Listening and Reading Skills
TABLE OF CONTENTS
1. Module 1 Notes ... 3
2. Module 2 Notes ... 24
3. Model Question Paper ... 88
4. Answer Key ... 94`;

export const HANDBOOK_3132 = `SEMESTER III DIPLOMA HANDBOOK
PROGRAMMING IN C
Course Code : 3132 Revision 2021
Module 1 : Introduction to C Programming
Variables, data types, operators and control statements with worked examples.`;

export const WPTC_TYPO_4141_ACTUALLY_4041 = `DIPLOMA EXAMINATION IN ENGINEERING - APRIL 2024
MICROCONTROLLER AND APPLICATIONS
(Revision 2021)
Maximum Marks : 75 Time : 3 Hours
M1.01 PART A Answer all questions in one or two sentences.`;
