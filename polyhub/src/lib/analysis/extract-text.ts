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
 */
export async function extractPdfText(
  bytes: Uint8Array,
  { maxPages = 25, maxCharacters = 20000 }: { maxPages?: number; maxCharacters?: number } = {},
): Promise<ExtractedDocument> {
  const document = await getDocument({
    data: bytes,
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  }).promise;

  const pages = Math.min(document.numPages, maxPages);
  const chunks: string[] = [];
  let length = 0;

  for (let index = 1; index <= pages; index += 1) {
    const page = await document.getPage(index);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    chunks.push(pageText);
    length += pageText.length;
    if (length >= maxCharacters) break;
  }

  await document.destroy();

  const text = chunks.join("\n\n").slice(0, maxCharacters);
  return { text, pageCount: document.numPages, truncated: document.numPages > pages || text.length >= maxCharacters };
}
