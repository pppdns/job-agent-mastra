import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MAX_PDF_BYTES } from "@copilot/shared";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { readPdf } = await import("./pdf");

const fixture = (name: string) =>
  new Uint8Array(readFileSync(resolve(import.meta.dirname, "../../../../fixtures/pdf", name)));

describe("readPdf", () => {
  it("extracts the text and page count of a PDF with a text layer", async () => {
    const result = await readPdf(fixture("listing.pdf"));
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.pages).toBeGreaterThanOrEqual(1);
    expect(result.text).toContain("Senior Platform Engineer");
    expect(result.text).toContain("Northwind Robotics");
  });

  it("refuses a PDF without a text layer", async () => {
    expect(await readPdf(fixture("scanned.pdf"))).toEqual({
      ok: false,
      error: expect.stringContaining("no selectable text"),
    });
  });

  it("refuses files that aren't PDFs, broken PDFs and oversized ones", async () => {
    const text = new TextEncoder().encode("hello, not a pdf");
    expect(await readPdf(text)).toEqual({ ok: false, error: "The attached file is not a PDF." });
    const broken = new TextEncoder().encode("%PDF-1.4\ngarbage");
    expect(await readPdf(broken)).toMatchObject({ ok: false });
    expect(await readPdf(new Uint8Array(MAX_PDF_BYTES + 1))).toMatchObject({
      ok: false,
      error: expect.stringContaining("larger than 5 MB"),
    });
  });
});
