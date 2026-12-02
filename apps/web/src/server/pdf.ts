import "server-only";
import { MAX_PDF_BYTES, MIN_PDF_TEXT_CHARS } from "@copilot/shared";
import { extractText } from "unpdf";

export type PdfRead = { ok: true; pages: number; text: string } | { ok: false; error: string };

const PDF_MAGIC = "%PDF-";

/** Checks an attached file is a readable PDF with a text layer, and extracts its text. */
export async function readPdf(bytes: Uint8Array): Promise<PdfRead> {
  if (bytes.byteLength > MAX_PDF_BYTES) {
    return { ok: false, error: `The PDF is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.` };
  }
  if (new TextDecoder().decode(bytes.subarray(0, PDF_MAGIC.length)) !== PDF_MAGIC) {
    return { ok: false, error: "The attached file is not a PDF." };
  }
  let pages: number;
  let text: string;
  try {
    // pdf.js may detach the buffer it is given: pass a copy.
    ({ totalPages: pages, text } = await extractText(new Uint8Array(bytes), { mergePages: true }));
  } catch {
    return { ok: false, error: "The PDF could not be read. Paste the listing text instead." };
  }
  text = text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length < MIN_PDF_TEXT_CHARS) {
    return {
      ok: false,
      error: "This PDF has no selectable text (a scan?). Paste the listing text instead.",
    };
  }
  return { ok: true, pages, text };
}
