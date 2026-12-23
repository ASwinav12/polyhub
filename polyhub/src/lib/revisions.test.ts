import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  branchScopeLabel,
  branchScopeMatches,
  detectExplicitRevisionMarkers,
  parseRevisionScheme,
  revisionBadgeLabel,
  revisionTitle,
} from "@/lib/revisions";

const BRANCHES = [
  { id: "ce-id", code: "CE", name: "Civil Engineering" },
  { id: "ec-id", code: "EC", name: "Electronics & Communication Engineering" },
  { id: "ee-id", code: "EE", name: "Electrical & Electronics Engineering" },
  { id: "me-id", code: "ME", name: "Mechanical Engineering" },
];

describe("branchScopeMatches + branchScopeLabel", () => {
  it("matches single-branch, unrestricted COMMON and scoped shared rows exactly", () => {
    assert.equal(branchScopeMatches({ branch_id: "ce-id" }, "ce-id"), true);
    assert.equal(branchScopeMatches({ branch_id: "ce-id" }, "me-id"), false);
    assert.equal(branchScopeMatches({ branch_id: null, applicable_branch_ids: null }, "me-id"), true);
    const shared = { branch_id: null, applicable_branch_ids: ["ec-id", "ee-id"] };
    assert.equal(branchScopeMatches(shared, "ec-id"), true);
    assert.equal(branchScopeMatches(shared, "ee-id"), true);
    assert.equal(branchScopeMatches(shared, "me-id"), false);
    assert.equal(branchScopeMatches(shared, "ce-id"), false);
    assert.equal(branchScopeMatches(shared, null), true, "no branch filter shows every row");
  });

  it("formats scoped shared labels with branch codes rather than COMMON", () => {
    assert.equal(branchScopeLabel({ branch_id: "ce-id" }, BRANCHES), "Civil Engineering (CE)");
    assert.equal(branchScopeLabel({ branch_id: null, applicable_branch_ids: null }, BRANCHES), "All branches");
    assert.equal(
      branchScopeLabel({ branch_id: null, applicable_branch_ids: ["ee-id", "ce-id", "ec-id"] }, BRANCHES),
      "Shared: CE · EC · EE",
    );
  });
});

describe("revision parsing + explicit markers", () => {
  it("narrows valid schemes and rejects arbitrary strings", () => {
    assert.equal(parseRevisionScheme("2015"), "2015");
    assert.equal(parseRevisionScheme("2019"), "2019");
    assert.equal(parseRevisionScheme("2021"), "2021");
    assert.equal(parseRevisionScheme("2022"), "2022");
    assert.equal(parseRevisionScheme("2026"), "2026");
    assert.equal(parseRevisionScheme("2010"), null);
    assert.equal(parseRevisionScheme("rev2021"), "2021");
    assert.equal(parseRevisionScheme(""), null);
    assert.equal(revisionBadgeLabel("2021"), "Rev 2021");
    assert.equal(revisionBadgeLabel("2019"), "Rev 2019 (P)");
    assert.equal(revisionTitle("2021"), "Revision 2021");
    assert.equal(revisionTitle(null), "Revision 2021");
  });

  it("detects TED headers, spaced REVISION letters and Part-Time 2019 remapping", () => {
    assert.equal(detectExplicitRevisionMarkers("TED (21) - 4001 REVISION 2021")[0]?.revision, "2021");
    assert.equal(detectExplicitRevisionMarkers("R E V I S I O N  2 0 2 6")[0]?.revision, "2026");
    const pt = detectExplicitRevisionMarkers("PART-TIME DIPLOMA EXAMINATION TED (15) 3021");
    assert.equal(pt[0]?.revision, "2019");
    assert.equal(pt[0]?.partTime, true);
    const kgce = detectExplicitRevisionMarkers("KERALA GOVERNMENT CERTIFICATE EXAMINATION REVISION 2022");
    assert.equal(kgce[0]?.revision, "2022");
  });

  it("ignores negated scheme mentions (POLY PMNA source declarations)", () => {
    // Real Rev 2026 handbook cover: states its scheme, then denies the others.
    const cover = `POLY PMNA · DIPLOMA CURRICULUM REVISION 2026
Course 1003 — Engineering Graphics. Revision: 2026.
No Revision 2021 course content has been merged.`;
    assert.deepEqual(
      detectExplicitRevisionMarkers(cover).map((m) => m.revision),
      ["2026"],
    );
    const rev2021 = `DIPLOMA HANDBOOK — Revision 2021
No Revision 2026 content is included. Based on TED (21) only.`;
    assert.deepEqual(
      detectExplicitRevisionMarkers(rev2021).map((m) => m.revision),
      ["2021"],
    );
    // A genuine conflict (both asserted, neither negated) still reports both.
    assert.deepEqual(
      detectExplicitRevisionMarkers("Revision 2026 syllabus, mapped to Revision 2021 outcomes").map((m) => m.revision).sort(),
      ["2021", "2026"],
    );
  });
});
