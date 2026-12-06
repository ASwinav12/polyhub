import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { categorizeNotification, fitTitleForDb } from "@/lib/sbte/classify";
import { toSafeOfficialUrl } from "@/lib/sbte/config";
import { SbteFetchError, buildSbtePageUrl, fetchSbteNotifications } from "@/lib/sbte/fetch";
import { parseSbteDate, parseSbteNotificationsHtml } from "@/lib/sbte/parse";

const PAGE_URL = "https://www.sbte.kerala.gov.in/public/listNotif/all?page=1";

const LONG_TITLE =
  "Technical Education – Examination Wing - Diploma Examination in Engineering / Technology / Management / Commercial Practice, November 2026 – Revision 2015 Scheme-(2015-16 to 2019-20 Admission)- Semester 1 to 6 (Supplementary) & Revision 2019 - Part-Time, Semester 1 to 7 (Regular/ Supplementary) – Regarding";

function row(opts: {
  n: number;
  type?: string;
  ref?: string;
  title: string;
  href?: string;
  isNew?: boolean;
}) {
  return `<tr>
    <td>${opts.n}</td>
    <td>${opts.type ?? "Notification"}</td>
    <td>${opts.ref ?? "23-10-2026<br><br>CTETVM/1962/2026-D1"}</td>
    <td>${opts.title}${opts.isNew ? '<img src="/img/new.gif" alt="new">' : ""}</td>
    <td><a href="${opts.href ?? `/downloadAttachment/35672fef-78be-4ab8-9312-2672d51115${String(opts.n).padStart(2, "0")}`}">Download</a> <a href="#" onclick="openModal(${opts.n})">View</a></td>
  </tr>`;
}

function sbtePage(rows: string[]) {
  return `<!doctype html><html><body>
    <table class="table"><thead><tr><th>#</th><th>Type</th><th>Reference</th><th>Title</th><th>Action</th></tr></thead>
    <tbody>${rows.join("\n")}</tbody></table>
  </body></html>`;
}

describe("categorizeNotification", () => {
  it("maps real SBTE titles onto existing notification categories", () => {
    assert.equal(categorizeNotification("TIMETABLE - DIPLOMA EXAMINATION NOVEMBER 2026 (Regular/Supplementary)"), "timetable");
    assert.equal(categorizeNotification("Timetable 2021 Scheme Diploma exam Nov 2026 -S3,S5 regular ,and S1, S6 Supplementary"), "timetable");
    assert.equal(categorizeNotification("Exam Notification ... is extended to Revision 2021 Semester1"), "registration_deadline");
    assert.equal(categorizeNotification("Semester Registration of students - Odd Semester 2026-27 (LET)"), "registration_deadline");
    assert.equal(categorizeNotification("Diploma Examination - Revision (2010) - Mercy chance - Notification published."), "supplementary");
    assert.equal(categorizeNotification("Postponement of the Diploma Examination"), "exam_notification");
    assert.equal(categorizeNotification("Diploma Examination April 2026 - Result Published"), "results");
    assert.equal(categorizeNotification("Revaluation result of Diploma Examination"), "results");
    assert.equal(categorizeNotification("സ.ഉ.(സാധാ) നം.1202/2026/HEDN തീയതി,തിരുവനന്തപുരം, 24-09-2026"), "circular");
    assert.equal(categorizeNotification("Annual sports meet at polytechnic colleges"), "other");
  });

  it("fits long titles within the 240-character database check", () => {
    assert.ok(LONG_TITLE.length > 240);
    const fitted = fitTitleForDb(LONG_TITLE);
    assert.ok(fitted.length <= 240);
    assert.ok(fitted.endsWith("…"));
    assert.equal(fitTitleForDb("Short title"), "Short title");
    assert.equal(fitTitleForDb("X".repeat(300)).length, 240);
  });
});

describe("URL allowlist & date parsing", () => {
  it("accepts only HTTPS official hosts and upgrades official HTTP links", () => {
    assert.equal(
      toSafeOfficialUrl("/downloadAttachment/568d1234-09ef-4f57-82ba-9cabc8648dd4", PAGE_URL),
      "https://www.sbte.kerala.gov.in/downloadAttachment/568d1234-09ef-4f57-82ba-9cabc8648dd4",
    );
    assert.equal(toSafeOfficialUrl("http://sbte.kerala.gov.in/a#top"), "https://sbte.kerala.gov.in/a");
    assert.equal(toSafeOfficialUrl("https://evil.example.com/a.pdf", PAGE_URL), null);
    assert.equal(toSafeOfficialUrl("https://sbte.kerala.gov.in.evil.com/a", PAGE_URL), null);
    assert.equal(toSafeOfficialUrl("javascript:alert(1)", PAGE_URL), null);
    assert.equal(toSafeOfficialUrl("data:text/html,hi", PAGE_URL), null);
    assert.equal(toSafeOfficialUrl("https://user:pass@sbte.kerala.gov.in/a", PAGE_URL), null);
    assert.equal(toSafeOfficialUrl("https://sbte.kerala.gov.in:8443/a", PAGE_URL), null);
    assert.equal(toSafeOfficialUrl("#", PAGE_URL), null);
  });

  it("builds paginated listing URLs from both listNotifIndx and listNotif", () => {
    assert.equal(
      buildSbtePageUrl("https://www.sbte.kerala.gov.in/public/listNotifIndx", 2),
      "https://www.sbte.kerala.gov.in/public/listNotif/all?page=2",
    );
    assert.throws(() => buildSbtePageUrl("http://169.254.169.254/latest/meta-data", 1), SbteFetchError);
  });

  it("parses DD-MM-YYYY strictly", () => {
    assert.equal(parseSbteDate("16-11-2026"), "2026-11-16");
    assert.equal(parseSbteDate("05/12/2026"), "2026-12-05");
    assert.equal(parseSbteDate("31-02-2026"), null);
    assert.equal(parseSbteDate("31-11-2026"), null);
    assert.equal(parseSbteDate("12-25-2026"), null);
    assert.equal(parseSbteDate("no date"), null);
  });
});

describe("parseSbteNotificationsHtml", () => {
  it("parses SBTE Information Corner rows: titles, dates, references, types, badges and attachment URLs", () => {
    const html = sbtePage([
      row({
        n: 1,
        ref: "16-11-2026<br> <br>No: CTETVM/1962/2026-D1",
        title: "DIPLOMA EXAMINATION NOVEMBER 2026 (REV'26) SEMESTER 1 (Regular)",
        href: "/downloadAttachment/568d1234-09ef-4f57-82ba-9cabc8648dd4",
        isNew: true,
      }),
      row({ n: 2, title: "Postponement of the Diploma Examination" }),
      row({ n: 3, type: "News", title: "KGCE Exam April 2026 - Time Table" }),
      row({ n: 4, title: LONG_TITLE }),
      row({
        n: 5,
        ref: "24-09-2026<br><br>സ.ഉ.(സാധാ) നം.1202/2026/HEDN",
        title: "സ.ഉ.(സാധാ) നം.1202/2026/HEDN തീയതി,തിരുവനന്തപുരം, 24-09-2026",
      }),
    ]);
    const { items, candidateRows } = parseSbteNotificationsHtml(html, PAGE_URL);
    assert.equal(candidateRows, 5);
    assert.equal(items.length, 5);

    const first = items[0];
    assert.equal(first.externalId, "sbte:568d1234-09ef-4f57-82ba-9cabc8648dd4");
    assert.equal(first.publishedOn, "2026-11-16");
    assert.equal(first.referenceNo, "CTETVM/1962/2026-D1");
    assert.equal(first.sourceName, "SBTE Kerala");
    assert.equal(first.isNewOnSource, true);
    assert.equal(first.upstreamType, "notification");
    assert.ok(!first.title.includes("new"));
    assert.equal(items[2].upstreamType, "news");
    assert.equal(items[2].category, "timetable");

    const long = items[3];
    assert.ok(long.title.length <= 240);
    assert.ok(long.body.startsWith(LONG_TITLE));
    assert.equal(items[4].category, "circular");
  });

  it("deduplicates within a batch and drops untrusted or javascript: links", () => {
    const html = sbtePage([
      row({ n: 1, title: "Diploma Examination Notification" }),
      row({ n: 2, title: "Diploma Examination Notification (copy)", href: "/downloadAttachment/35672fef-78be-4ab8-9312-2672d5111501" }),
      row({ n: 3, title: "Off domain circular", href: "https://attacker.example/x.pdf" }),
      row({ n: 4, title: "Script link circular", href: "javascript:alert(1)" }),
      row({ n: 5, title: "Valid timetable 2026" }),
    ]);
    const { items, skipped } = parseSbteNotificationsHtml(html, PAGE_URL);
    assert.equal(items.length, 2);
    assert.deepEqual(
      skipped.map((s) => s.reason).sort(),
      ["duplicate_in_batch", "missing_attachment", "untrusted_or_missing_source_url"],
    );
  });

  it("tolerates reordered columns when headers are present", () => {
    const html = `<table><tr><th>Title</th><th>Action</th><th>Reference</th><th>Type</th></tr>
      <tr><td>Revised syllabus circular 2026</td>
          <td><a href="/downloadAttachment/11111111-2222-4333-8444-555555555555">Download</a></td>
          <td>01-12-2026<br>C2/6770/2026</td><td>News</td></tr></table>`;
    const { items } = parseSbteNotificationsHtml(html, PAGE_URL);
    assert.equal(items.length, 1);
    assert.equal(items[0].publishedOn, "2026-12-01");
    assert.equal(items[0].referenceNo, "C2/6770/2026");
    assert.equal(items[0].category, "circular");
    assert.equal(items[0].upstreamType, "news");
  });
});

describe("fetchSbteNotifications", () => {
  const validHtml = sbtePage([
    row({ n: 1, title: "Diploma Exam Timetable Nov 2026" }),
    row({ n: 2, title: "Diploma Exam Notification Nov 2026" }),
    row({ n: 3, title: "Semester Registration Circular 2026" }),
  ]);

  it("rejects non-allowlisted listing URLs before any network request", async () => {
    let called = false;
    await assert.rejects(
      fetchSbteNotifications({
        listUrl: "https://127.0.0.1/admin",
        fetchImpl: (async () => {
          called = true;
          return new Response(validHtml);
        }) as typeof fetch,
      }),
      (error: unknown) => error instanceof SbteFetchError && error.code === "invalid_source_url",
    );
    assert.equal(called, false);
  });

  it("retries a transient 503 once and succeeds", async () => {
    let calls = 0;
    const result = await fetchSbteNotifications({
      fetchImpl: (async () => {
        calls += 1;
        return calls === 1
          ? new Response("busy", { status: 503 })
          : new Response(validHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
      }) as typeof fetch,
    });
    assert.equal(calls, 2);
    assert.equal(result.items.length, 3);
    assert.equal(result.pagesFetched, 1);
  });

  it("trips the circuit breaker on a redesigned/empty page", async () => {
    await assert.rejects(
      fetchSbteNotifications({
        fetchImpl: (async () =>
          new Response("<html><body><h1>Maintenance</h1></body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          })) as typeof fetch,
      }),
      (error: unknown) => error instanceof SbteFetchError && error.code === "upstream_format_changed",
    );
  });

  it("blocks redirects to non-allowlisted hosts and oversized responses", async () => {
    const redirected = new Response(validHtml, { status: 200, headers: { "content-type": "text/html" } });
    Object.defineProperty(redirected, "url", { value: "https://evil.example.com/login" });
    await assert.rejects(
      fetchSbteNotifications({ fetchImpl: (async () => redirected) as typeof fetch }),
      (error: unknown) => error instanceof SbteFetchError && error.code === "upstream_redirect_blocked",
    );

    await assert.rejects(
      fetchSbteNotifications({
        fetchImpl: (async () =>
          new Response(validHtml, {
            status: 200,
            headers: { "content-type": "text/html", "content-length": String(5 * 1024 * 1024) },
          })) as typeof fetch,
      }),
      (error: unknown) => error instanceof SbteFetchError && error.code === "upstream_too_large",
    );
  });
});
