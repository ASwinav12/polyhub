import { createHash } from "node:crypto";
import { load, type CheerioAPI } from "cheerio";
import { categorizeNotification, fitTitleForDb } from "@/lib/sbte/classify";
import { MAX_ITEMS_PER_SYNC, toSafeOfficialUrl } from "@/lib/sbte/config";
import {
  SBTE_SOURCE_NAME,
  type NormalizedSbteItem,
  type SbteUpstreamType,
} from "@/lib/sbte/shared";

type Cell = ReturnType<CheerioAPI>;

export type SkippedSbteRow = { index: number; reason: string };

export type ParsedSbtePage = {
  items: NormalizedSbteItem[];
  candidateRows: number;
  skipped: SkippedSbteRow[];
};

function collapseWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/** Normalized title key used for legacy/manual-row matching and in-batch dedup. */
export function normalizeTitleKey(value: string) {
  return collapseWhitespace(value)
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"');
}

/**
 * Parses SBTE's `DD-MM-YYYY` (also `DD/MM/YYYY` or `DD.MM.YYYY`) date into
 * `YYYY-MM-DD`, rejecting impossible calendar dates and implausible years.
 */
export function parseSbteDate(text: string, maxYear = new Date().getUTCFullYear() + 2): string | null {
  const match = text.match(/\b(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4})\b/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (year < 2010 || year > maxYear || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function textWithLineBreaks(cell: Cell): string[] {
  const clone = cell.clone();
  clone.find("br").replaceWith("\n");
  return clone
    .text()
    .split(/\n+/)
    .map(collapseWhitespace)
    .filter(Boolean);
}

/** Splits SBTE's Reference cell (`16-11-2026` + `No: CTETVM/1962/2026-D1`). */
export function parseReferenceCell(cell: Cell) {
  const lines = textWithLineBreaks(cell);
  const joined = lines.join(" ");
  const publishedOn = parseSbteDate(joined);
  const referenceNo =
    collapseWhitespace(
      joined
        .replace(/\b\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{4}\b/g, " ")
        .replace(/\b(?:no|ref|reference)\s*[:.]?\s*/gi, " "),
    )
      .replace(/^[-–—/:.\s]+|[-–—/:.\s]+$/g, "")
      .slice(0, 160) || null;
  return { publishedOn, referenceNo };
}

function detectUpstreamType(raw: string): SbteUpstreamType {
  return raw.toLowerCase().includes("news") ? "news" : "notification";
}

function extractExternalId(sourceUrl: string): string {
  const { pathname } = new URL(sourceUrl);
  const uuidMatch = pathname.match(
    /\/downloadAttachment\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  if (uuidMatch) return `sbte:${uuidMatch[1].toLowerCase()}`;
  const digest = createHash("sha256").update(sourceUrl).digest("hex").slice(0, 32);
  return `sbte:url:${digest}`;
}

function computeContentHash(item: {
  fullTitle: string;
  category: string;
  publishedOn: string | null;
  referenceNo: string | null;
  sourceUrl: string;
  upstreamType: SbteUpstreamType;
}) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        normalizeTitleKey(item.fullTitle),
        item.category,
        item.publishedOn ?? "",
        item.referenceNo ?? "",
        item.sourceUrl,
        item.upstreamType,
      ]),
    )
    .digest("hex");
}

function buildBody(item: {
  fullTitle: string;
  title: string;
  upstreamType: SbteUpstreamType;
  publishedOn: string | null;
  referenceNo: string | null;
  listingUrl: string;
}) {
  const lines: string[] = [];
  if (item.fullTitle !== item.title) lines.push(item.fullTitle, "");
  const kind = item.upstreamType === "news" ? "news update" : "notification";
  const ref = item.referenceNo ? ` Reference: ${item.referenceNo}.` : "";
  lines.push(
    `Official ${kind} published by ${SBTE_SOURCE_NAME}${item.publishedOn ? ` on ${item.publishedOn}` : ""}.${ref}`,
    "",
    `Mirrored from the SBTE Kerala Information Corner (${item.listingUrl}).`,
    "Open the original attachment to confirm exact dates, eligibility, fees and instructions.",
  );
  return lines.join("\n");
}

/** Maps column positions from the table header so column reordering is tolerated. */
function headerColumnMap($: CheerioAPI, row: Cell) {
  const table = row.closest("table");
  const headerCells = table.find("tr").first().find("th, td");
  if (headerCells.length < 4) return null;
  const map: Partial<Record<"type" | "reference" | "title" | "action", number>> = {};
  headerCells.each((index, el) => {
    const label = $(el).text().trim().toLowerCase();
    if (label === "type" || label === "category") map.type = index;
    else if (label.includes("reference") || label === "date") map.reference = index;
    else if (label.includes("title") || label.includes("subject")) map.title = index;
    else if (label.includes("action") || label.includes("download")) map.action = index;
  });
  return map.type !== undefined && map.reference !== undefined && map.title !== undefined ? map : null;
}

function findAttachmentHref($: CheerioAPI, scope: Cell): string | null {
  let href: string | null = null;
  scope.find("a[href]").each((_, el) => {
    if (href) return;
    const candidate = ($(el).attr("href") ?? "").trim();
    if (/\/downloadAttachment\//i.test(candidate) || /\.pdf(\?|$)/i.test(candidate)) {
      href = candidate;
    }
  });
  return href;
}

/**
 * Parses SBTE Kerala's server-rendered Information Corner table.
 * Pure function: never mutates state and never trusts upstream URLs or lengths.
 */
export function parseSbteNotificationsHtml(html: string, pageUrl: string): ParsedSbtePage {
  const $ = load(html);
  const items: NormalizedSbteItem[] = [];
  const skipped: SkippedSbteRow[] = [];
  const seenExternalIds = new Set<string>();
  const seenUrls = new Set<string>();
  const seenTitleDates = new Set<string>();
  let candidateRows = 0;

  $("tr").each((rowIndex, rowEl) => {
    if (items.length >= MAX_ITEMS_PER_SYNC) return;
    const row = $(rowEl);
    if (row.find("th").length > 0) return;
    const cells = row.find("td");
    if (cells.length < 4) return;

    const directHref = findAttachmentHref($, row);
    const columns = headerColumnMap($, row);
    let typeCell: Cell;
    let refCell: Cell;
    let titleCell: Cell;
    let actionCell: Cell;

    if (columns) {
      typeCell = cells.eq(columns.type!);
      refCell = cells.eq(columns.reference!);
      titleCell = cells.eq(columns.title!);
      actionCell = cells.eq(columns.action ?? cells.length - 1);
    } else if (cells.length >= 5 && /^\s*\d+\s*$/.test(cells.eq(0).text())) {
      typeCell = cells.eq(1);
      refCell = cells.eq(2);
      titleCell = cells.eq(3);
      actionCell = cells.eq(4);
    } else {
      typeCell = cells.eq(0);
      refCell = cells.eq(1);
      titleCell = cells.eq(2);
      actionCell = cells.eq(cells.length - 1);
    }

    const href = directHref ?? findAttachmentHref($, actionCell);
    if (!href && !/\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(refCell.text())) return;
    candidateRows += 1;

    const titleClone = titleCell.clone();
    const isNewOnSource = titleClone.find('img[src*="new" i]').length > 0;
    titleClone.find("img, script, style").remove();
    const fullTitle = collapseWhitespace(titleClone.text());
    if (fullTitle.length < 5) {
      skipped.push({ index: rowIndex, reason: "title_missing" });
      return;
    }

    const sourceUrl = toSafeOfficialUrl(href, pageUrl);
    if (!sourceUrl) {
      skipped.push({ index: rowIndex, reason: href ? "untrusted_or_missing_source_url" : "missing_attachment" });
      return;
    }

    const externalId = extractExternalId(sourceUrl);
    const { publishedOn, referenceNo } = parseReferenceCell(refCell);
    const titleDateKey = `${normalizeTitleKey(fullTitle)}|${publishedOn ?? ""}`;
    if (seenExternalIds.has(externalId) || seenUrls.has(sourceUrl) || seenTitleDates.has(titleDateKey)) {
      skipped.push({ index: rowIndex, reason: "duplicate_in_batch" });
      return;
    }
    seenExternalIds.add(externalId);
    seenUrls.add(sourceUrl);
    seenTitleDates.add(titleDateKey);

    const upstreamType = detectUpstreamType(typeCell.text());
    const title = fitTitleForDb(fullTitle);
    const category = categorizeNotification(fullTitle);
    const listingUrl = toSafeOfficialUrl(pageUrl) ?? pageUrl;
    const body = buildBody({ fullTitle, title, upstreamType, publishedOn, referenceNo, listingUrl });
    const contentHash = computeContentHash({
      fullTitle,
      category,
      publishedOn,
      referenceNo,
      sourceUrl,
      upstreamType,
    });

    items.push({
      externalId,
      title,
      fullTitle: fullTitle.slice(0, 2000),
      body: body.slice(0, 20_000),
      category,
      sourceUrl,
      sourceName: SBTE_SOURCE_NAME,
      listingUrl,
      publishedOn,
      referenceNo,
      upstreamType,
      isNewOnSource,
      contentHash,
    });
  });

  // Newest publication date first; undated items keep their upstream position at the end.
  items.sort((a, b) => (b.publishedOn ?? "").localeCompare(a.publishedOn ?? ""));
  return { items, candidateRows, skipped };
}
