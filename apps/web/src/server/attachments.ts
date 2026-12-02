import "server-only";
import { saveUpload } from "@copilot/db";
import type { StoredPdf } from "@/server/chat-body";
import { appDb } from "@/server/db";
import { readPdf } from "@/server/pdf";

/** Reads an attached PDF and stores it with its text; the error is shown to the user. */
export async function storePdf(
  file: { data: Uint8Array; filename?: string },
  threadId: string,
): Promise<{ ok: true; pdf: StoredPdf } | { ok: false; error: string }> {
  const read = await readPdf(file.data);
  if (!read.ok) return read;
  const upload = await saveUpload(await appDb(), {
    fileName: file.filename?.trim() || "attachment.pdf",
    mediaType: "application/pdf",
    pages: read.pages,
    text: read.text,
    data: file.data,
    threadId,
  });
  return { ok: true, pdf: upload };
}
