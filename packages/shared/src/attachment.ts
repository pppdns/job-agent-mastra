// A PDF the user attaches in the chat reaches the agent as text only: the web app extracts it,
// stores the file (`app_uploads`) and sends this block in the user message. The agent reads the
// listing from it, and the web app renders it as an attachment chip instead of text.

/** Largest PDF the chat accepts (stays under Next's 10 MB request body cap as base64). */
export const MAX_PDF_BYTES = 5 * 1024 * 1024;

/** Extracted text kept per upload (the same bound as a pasted listing). */
export const MAX_UPLOAD_TEXT_CHARS = 50_000;

/** Less extracted text than this means no text layer (a scan): the chat refuses the PDF. */
export const MIN_PDF_TEXT_CHARS = 100;

export type PdfAttachment = {
  id: string;
  name: string;
  pages: number;
  truncated: boolean;
  text: string;
};

const TAG = "attached-pdf";
const BLOCK = new RegExp(`<${TAG}\\s([^>]*)>\\n?([\\s\\S]*?)\\n?</${TAG}>`, "g");
const ANY_TAG = new RegExp(`</?${TAG}`, "gi");
const ATTRIBUTE = /([a-z]+)="([^"]*)"/g;

const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const unescapeAttribute = (value: string) =>
  value
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/** The message text for an attached PDF. Tags inside the PDF's text are defused. */
export function pdfAttachmentBlock(pdf: PdfAttachment): string {
  const attributes = [
    `id="${escapeAttribute(pdf.id)}"`,
    `name="${escapeAttribute(pdf.name)}"`,
    `pages="${pdf.pages}"`,
    ...(pdf.truncated ? ['truncated="true"'] : []),
  ].join(" ");
  const text = pdf.text.replace(ANY_TAG, (tag) => tag.replace("<", "‹"));
  return `<${TAG} ${attributes}>\n${text}\n</${TAG}>`;
}

/** The attached PDFs in a message's text, and the text the user typed around them. */
export function parsePdfAttachments(text: string): { pdfs: PdfAttachment[]; rest: string } {
  const pdfs: PdfAttachment[] = [];
  const rest = text.replace(BLOCK, (_, rawAttributes: string, body: string) => {
    const attributes = Object.fromEntries(
      [...rawAttributes.matchAll(ATTRIBUTE)].map(([, key, value]) => [
        key,
        unescapeAttribute(value ?? ""),
      ]),
    );
    pdfs.push({
      id: attributes.id ?? "",
      name: attributes.name ?? "attachment.pdf",
      pages: Number(attributes.pages) || 0,
      truncated: attributes.truncated === "true",
      text: body,
    });
    return "";
  });
  return { pdfs, rest: rest.trim() };
}
