"use client";

import { MAX_PDF_BYTES, parsePdfAttachments } from "@copilot/shared";
import type { FileUIPart, UIMessage } from "ai";
import { FileTextIcon, XIcon } from "lucide-react";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment";

/** A PDF shown on a user message: from the sent file part, or the block stored in history. */
export type MessagePdf = { name: string; pages?: number; uploadId?: string };

/** A user message's typed text and attached PDFs (the PDF text itself is never shown). */
export function userMessageContent(message: UIMessage): { text: string; pdfs: MessagePdf[] } {
  const pdfs: MessagePdf[] = [];
  const texts: string[] = [];
  for (const part of message.parts) {
    if (part.type === "file" && part.mediaType === "application/pdf") {
      pdfs.push({ name: part.filename ?? "attachment.pdf" });
    } else if (part.type === "text") {
      const parsed = parsePdfAttachments(part.text);
      for (const pdf of parsed.pdfs) {
        pdfs.push({ name: pdf.name, pages: pdf.pages, uploadId: pdf.id || undefined });
      }
      if (parsed.rest) texts.push(parsed.rest);
    }
  }
  return { text: texts.join("\n"), pdfs };
}

/** Why a picked file can't be attached, checked before sending; the server checks again. */
export function pdfFileProblem(file: File): string | undefined {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf) return "Only PDF files can be attached.";
  if (file.size > MAX_PDF_BYTES) return `The PDF is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.`;
  return undefined;
}

/** The file part sent to /api/chat (inline data URL, always typed as a PDF). */
export async function pdfFilePart(file: File): Promise<FileUIPart> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return {
    type: "file",
    mediaType: "application/pdf",
    filename: file.name,
    url: `data:application/pdf;base64,${btoa(binary)}`,
  };
}

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** One PDF chip: in the composer (with remove and errors) or on a sent message (opens the file). */
export function PdfChip({
  name,
  pages,
  size,
  uploadId,
  error,
  onRemove,
}: MessagePdf & { size?: number; error?: string; onRemove?: () => void }) {
  const details =
    error ??
    [
      "PDF",
      pages ? `${pages} page${pages === 1 ? "" : "s"}` : undefined,
      size ? formatSize(size) : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <Attachment state={error ? "error" : "done"} size="sm" className="max-w-full">
      {uploadId && (
        <AttachmentTrigger asChild>
          <a href={`/api/uploads/${uploadId}`} target="_blank" rel="noopener noreferrer">
            <span className="sr-only">Open {name}</span>
          </a>
        </AttachmentTrigger>
      )}
      <AttachmentMedia variant="icon">
        <FileTextIcon />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{name}</AttachmentTitle>
        <AttachmentDescription role={error ? "alert" : undefined}>{details}</AttachmentDescription>
      </AttachmentContent>
      {onRemove && (
        <AttachmentActions>
          <AttachmentAction onClick={onRemove} aria-label={`Remove ${name}`}>
            <XIcon />
          </AttachmentAction>
        </AttachmentActions>
      )}
    </Attachment>
  );
}
