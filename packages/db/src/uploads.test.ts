import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_UPLOAD_TEXT_CHARS } from "@copilot/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { createDb, type Db, migrateDb } from "./index";
import { addSource, upsertJob } from "./jobs";
import { getUpload, getUploadFile, saveUpload } from "./uploads";

let db: Db;

beforeEach(async () => {
  db = createDb(`file:${join(mkdtempSync(join(tmpdir(), "uploads-")), "test.db")}`);
  await migrateDb(db);
});

const bytes = new TextEncoder().encode("%PDF-1.4 fake");

describe("uploads", () => {
  it("stores the file and its text, and reads them back separately", async () => {
    const saved = await saveUpload(db, {
      fileName: "listing.pdf",
      mediaType: "application/pdf",
      pages: 2,
      text: "Senior Engineer at Acme",
      data: bytes,
      threadId: "t1",
    });
    expect(saved).toMatchObject({ size: bytes.byteLength, pages: 2, truncated: false });
    expect(await getUpload(db, saved.id)).toEqual(saved);
    const file = await getUploadFile(db, saved.id);
    expect(file?.fileName).toBe("listing.pdf");
    expect(new Uint8Array(file?.data ?? [])).toEqual(bytes);
    expect(await getUpload(db, "missing")).toBeNull();
  });

  it("bounds the text", async () => {
    const saved = await saveUpload(db, {
      fileName: "long.pdf",
      mediaType: "application/pdf",
      pages: 40,
      text: "x".repeat(MAX_UPLOAD_TEXT_CHARS + 10),
      data: bytes,
    });
    expect(saved.truncated).toBe(true);
    expect(saved.text).toHaveLength(MAX_UPLOAD_TEXT_CHARS);
  });

  it("links a pdf source to its upload", async () => {
    const upload = await saveUpload(db, {
      fileName: "listing.pdf",
      mediaType: "application/pdf",
      pages: 1,
      text: "Senior Engineer at Acme",
      data: bytes,
    });
    const { job } = await upsertJob(db, { company: "Acme", title: "Senior Engineer" });
    const { source } = await addSource(db, {
      jobId: job.id,
      kind: "pdf",
      provider: "user",
      content: upload.text,
      uploadId: upload.id,
    });
    expect(source).toMatchObject({ kind: "pdf", uploadId: upload.id, url: null });
  });
});
