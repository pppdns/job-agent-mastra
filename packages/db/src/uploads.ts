import { randomUUID } from "node:crypto";
import { MAX_UPLOAD_TEXT_CHARS } from "@copilot/shared";
import { eq } from "drizzle-orm";
import type { Db } from "./index";
import { uploads } from "./schema";
import { serializeWrites } from "./write-lock";

export type NewUpload = {
  fileName: string;
  mediaType: string;
  pages: number;
  text: string;
  data: Uint8Array;
  threadId?: string | null;
};

export type UploadMeta = {
  id: string;
  fileName: string;
  mediaType: string;
  size: number;
  pages: number;
  text: string;
  truncated: boolean;
};

const META = {
  id: uploads.id,
  fileName: uploads.fileName,
  mediaType: uploads.mediaType,
  size: uploads.size,
  pages: uploads.pages,
  text: uploads.text,
  truncated: uploads.truncated,
};

/** Stores an attached file with its extracted text (bounded to `MAX_UPLOAD_TEXT_CHARS`). */
export function saveUpload(db: Db, input: NewUpload): Promise<UploadMeta> {
  const truncated = input.text.length > MAX_UPLOAD_TEXT_CHARS;
  const row = {
    id: randomUUID(),
    fileName: input.fileName,
    mediaType: input.mediaType,
    size: input.data.byteLength,
    pages: input.pages,
    text: truncated ? input.text.slice(0, MAX_UPLOAD_TEXT_CHARS) : input.text,
    truncated,
    data: Buffer.from(input.data),
    threadId: input.threadId ?? null,
  };
  return serializeWrites(db, async () => {
    await db.insert(uploads).values(row);
    const { data: _, threadId: __, ...meta } = row;
    return meta;
  });
}

/** An upload's metadata and text, without the file. */
export async function getUpload(db: Db, id: string): Promise<UploadMeta | null> {
  const [row] = await db.select(META).from(uploads).where(eq(uploads.id, id)).limit(1);
  return row ?? null;
}

/** An upload's file. */
export async function getUploadFile(
  db: Db,
  id: string,
): Promise<{ fileName: string; mediaType: string; data: Buffer } | null> {
  const [row] = await db
    .select({ fileName: uploads.fileName, mediaType: uploads.mediaType, data: uploads.data })
    .from(uploads)
    .where(eq(uploads.id, id))
    .limit(1);
  return row ?? null;
}
