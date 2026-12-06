import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IngestionFetchError, PoliteFetcher, hasPdfMagic, sha256Hex } from "@/lib/ingestion/fetch";
import type { IngestionCandidate } from "@/lib/ingestion/shared";

const CANDIDATE: IngestionCandidate = {
  source: "nss_pandalam",
  sourceUrl: "https://nsspolytechnic.ac.in/pdf/questions/general/1001.pdf",
  indexUrl: "https://nsspolytechnic.ac.in/questions.php",
  fileName: "1001.pdf",
  sourceLabel: "1001",
  hint: { subjectCode: "1001" },
};

describe("hasPdfMagic + sha256Hex", () => {
  it("validates %PDF magic bytes and rejects HTML", () => {
    assert.equal(hasPdfMagic(new TextEncoder().encode("%PDF-1.7\n...")), true);
    assert.equal(hasPdfMagic(new TextEncoder().encode("%PDF<html>")), false);
    assert.equal(hasPdfMagic(new TextEncoder().encode("<!doctype html><html>%PDF")), false);
    assert.equal(hasPdfMagic(new TextEncoder().encode("%PD")), false);
  });

  it("hashes known bytes with SHA-256", async () => {
    assert.equal(
      await sha256Hex(new TextEncoder().encode("abc")),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("PoliteFetcher", () => {
  it("blocks off-domain URLs before making any request", async () => {
    let calls = 0;
    const fetcher = new PoliteFetcher({
      fetchImpl: (async () => {
        calls += 1;
        return new Response("%PDF-1.4");
      }) as typeof fetch,
    });
    await assert.rejects(
      () => fetcher.fetchPdf({ ...CANDIDATE, sourceUrl: "https://evil.example/1001.pdf" }),
      (e: unknown) => e instanceof IngestionFetchError && e.code === "invalid_source_url",
    );
    assert.equal(calls, 0);
  });

  it("blocks off-domain redirects without following them", async () => {
    const fetcher = new PoliteFetcher({
      fetchImpl: (async () =>
        new Response(null, { status: 302, headers: { location: "https://drive.google.com/file/d/x" } })) as typeof fetch,
      sleep: async () => {},
    });
    await assert.rejects(
      () => fetcher.fetchPdf(CANDIDATE),
      (e: unknown) => e instanceof IngestionFetchError && e.code === "upstream_redirect_blocked",
    );
  });

  it("retries 429 once honoring Retry-After and enforces crawl delay between requests", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    let clock = 1_000;
    const fetcher = new PoliteFetcher({
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
        return new Response("%PDF-1.4\nbody", { headers: { "content-type": "application/pdf" } });
      }) as typeof fetch,
    });
    const first = await fetcher.fetchPdf(CANDIDATE);
    assert.equal(first.attempts, 2);
    assert.ok(sleeps.includes(2_000), "should honor Retry-After: 2");
    await fetcher.fetchPdf(CANDIDATE);
    assert.ok(sleeps.some((ms) => ms === 1_500), "NSS crawl delay (1.5s) should be applied between host requests");
  });

  it("does not retry deterministic not_pdf or too_large failures", async () => {
    let calls = 0;
    const fetcher = new PoliteFetcher({
      fetchImpl: (async () => {
        calls += 1;
        return new Response("<html><body>Not found</body></html>", { headers: { "content-type": "text/html" } });
      }) as typeof fetch,
      sleep: async () => {},
    });
    await assert.rejects(
      () => fetcher.fetchPdf(CANDIDATE),
      (e: unknown) => e instanceof IngestionFetchError && e.code === "not_pdf",
    );
    assert.equal(calls, 1);

    const big = new PoliteFetcher({
      fetchImpl: (async () =>
        new Response("%PDF", { headers: { "content-length": String(11 * 1024 * 1024) } })) as typeof fetch,
      sleep: async () => {},
    });
    await assert.rejects(
      () => big.fetchPdf(CANDIDATE),
      (e: unknown) => e instanceof IngestionFetchError && e.code === "too_large",
    );
  });

  it("caps streamed chunked bodies even without content-length", async () => {
    const chunk = new Uint8Array(64 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 40; i += 1) controller.enqueue(chunk);
        controller.close();
      },
    });
    const fetcher = new PoliteFetcher({
      fetchImpl: (async () => new Response(stream, { headers: { "content-type": "text/html" } })) as typeof fetch,
      sleep: async () => {},
    });
    await assert.rejects(
      () => fetcher.fetchHtml("https://nsspolytechnic.ac.in/questions.php", "nss_pandalam", 1024 * 1024),
      (e: unknown) => e instanceof IngestionFetchError && e.code === "too_large",
    );
  });

  it("rejects manifest hash mismatches and maps timeouts", async () => {
    const fetcher = new PoliteFetcher({
      fetchImpl: (async () => new Response("%PDF-1.4\nabc")) as typeof fetch,
      sleep: async () => {},
    });
    await assert.rejects(
      () => fetcher.fetchPdf({ ...CANDIDATE, expectedSha256: "0".repeat(64) }),
      (e: unknown) => e instanceof IngestionFetchError && e.code === "hash_mismatch",
    );

    const timingOut = new PoliteFetcher({
      timeoutMs: 5,
      sleep: async () => {},
      fetchImpl: ((_: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          // AbortSignal.timeout() uses an unref'd timer in Node; keep the loop
          // alive like a real open socket would until the abort fires.
          const keepAlive = setTimeout(() => {
            const err = new Error("socket never closed");
            err.name = "Error";
            reject(err);
          }, 500);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(keepAlive);
            const err = new Error("timed out");
            err.name = "TimeoutError";
            reject(err);
          });
        })) as typeof fetch,
    });
    await assert.rejects(
      () => timingOut.fetchPdf(CANDIDATE),
      (e: unknown) => e instanceof IngestionFetchError && e.code === "upstream_timeout",
    );
  });
});

describe("PoliteFetcher githubToken scoping", () => {
  it("sends Authorization only to api.github.com and strips it on cross-host redirects", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const fetcher = new PoliteFetcher({
      githubToken: "ghp_test_token",
      sleep: async () => {},
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        seen.push({ url, auth: headers.get("authorization") });
        if (url.startsWith("https://api.github.com/") && url.includes("redirect")) {
          return new Response(null, {
            status: 302,
            headers: { location: `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/${sha}/manifests/notes-2021.json` },
          });
        }
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });

    await fetcher.fetchJson(
      "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/commits?path=manifests/notes-2021.json&sha=main&per_page=1",
      "polypmna_notes",
      1024,
    );
    await fetcher.fetchJson(
      `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/${sha}/manifests/notes-2021.json`,
      "polypmna_notes",
      1024,
    );

    assert.equal(seen[0].auth, "Bearer ghp_test_token");
    assert.equal(seen[1].auth, null, "raw.githubusercontent.com must never receive the token");
  });
});
