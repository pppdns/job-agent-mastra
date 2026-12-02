import { MAX_PDF_BYTES } from "@copilot/shared";
import { z } from "zod";

/** Chat ids are also Mastra thread ids; new ones are UUIDs created in the browser. */
export const threadIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

export const MAX_MESSAGE_CHARS = 50_000;
export const MAX_TITLE_CHARS = 120;

const PDF_DATA_URL_PREFIX = "data:application/pdf;base64,";
/** Base64 length of the largest PDF the chat accepts. */
const MAX_PDF_BASE64_CHARS = Math.ceil(MAX_PDF_BYTES / 3) * 4;

const textPartSchema = z.object({
  type: z.literal("text"),
  text: z.string().max(MAX_MESSAGE_CHARS),
});

/**
 * One attached PDF, inline as a data URL (never a remote URL: the server never fetches one).
 * Parsing decodes it to `data`.
 */
const pdfPartSchema = z
  .object({
    type: z.literal("file"),
    mediaType: z.literal("application/pdf"),
    filename: z.string().max(255).optional(),
    url: z
      .string()
      .max(PDF_DATA_URL_PREFIX.length + MAX_PDF_BASE64_CHARS)
      .refine((url) => url.startsWith(PDF_DATA_URL_PREFIX), "not a PDF data URL")
      .refine((url) => /^[A-Za-z0-9+/]*={0,2}$/.test(url.slice(PDF_DATA_URL_PREFIX.length))),
  })
  .transform(({ url, ...part }) => ({
    ...part,
    data: new Uint8Array(Buffer.from(url.slice(PDF_DATA_URL_PREFIX.length), "base64")),
  }));

/**
 * Body the browser may send to /api/chat: one new user message for one thread, with text and at
 * most one attached PDF. Everything else the agent receives (memory, resource) is set server-side.
 */
export const chatRequestSchema = z.object({
  threadId: threadIdSchema,
  message: z.object({
    id: z.string().min(1).max(128),
    role: z.literal("user"),
    parts: z
      .array(z.discriminatedUnion("type", [textPartSchema, pdfPartSchema]))
      .min(1)
      .max(2)
      .refine(
        (parts) => parts.filter((p) => p.type === "text").length <= 1,
        "at most one text part",
      )
      .refine((parts) => parts.filter((p) => p.type === "file").length <= 1, "at most one PDF")
      .refine((parts) => parts.some((p) => p.type === "file" || p.text.trim()), "an empty message"),
  }),
});

export type ChatRequest = z.output<typeof chatRequestSchema>;
/** What the browser sends (the PDF still as a data URL). */
export type ChatRequestBody = z.input<typeof chatRequestSchema>;

export const threadTitleSchema = z.string().trim().min(1).max(MAX_TITLE_CHARS);

/** Approval "thread" recorded for edits made on the profile page rather than in a chat. */
export const PROFILE_PAGE_THREAD = "profile-page";
