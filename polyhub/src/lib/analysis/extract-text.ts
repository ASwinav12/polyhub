import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export type ExtractedDocument = {
  text: string;
  pageCount: number;
  truncated: boolean;
};

/**
 * Extracts text from a PDF entirely on the server. No network access, no
 * third-party service. Extraction stops after `maxPages` pages or
 * `maxCharacters` characters to keep memory and response size bounded.
 *
 * pdfjs transfers (and therefore detaches) the ArrayBuffer it is given, so we
 * always hand it a copy: callers can still hash or upload `bytes` afterwards.
 */
export async function extractPdfText(
  bytes: Uint8Array,
  { maxPages = 25, maxCharacters = 20000 }: { maxPages?: number; maxCharacters?: number } = {},
): Promise<ExtractedDocument> {
  const document = await getDocument({
    data: bytes.slice(),
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  }).promise;

  try {
    const pageCount = document.numPages;
    const pages = Math.min(pageCount, maxPages);
    const chunks: string[] = [];
    let length = 0;

    for (let index = 1; index <= pages; index += 1) {
      const page = await document.getPage(index);
      try {
        const content = await page.getTextContent();
        const pageText = content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        chunks.push(pageText);
        length += pageText.length;
      } finally {
        page.cleanup();
      }
      if (length >= maxCharacters) break;
    }

    const text = chunks.join("\n\n").slice(0, maxCharacters);
    return { text, pageCount, truncated: pageCount > pages || text.length >= maxCharacters };
  } finally {
    await document.destroy();
  }
}
