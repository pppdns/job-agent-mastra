import { pdfAttachmentBlock } from "@copilot/shared";
import type { MastraDBMessage } from "@mastra/core/agent/message-list";
import { describe, expect, it } from "vitest";
import { latestUserListing, latestUserText } from "./ingest-listing";

const message = (role: "user" | "assistant", text: string) =>
  ({
    id: text,
    role,
    createdAt: new Date(),
    content: { format: 2, parts: [{ type: "text", text }] },
  }) as MastraDBMessage;

describe("latestUserText", () => {
  it("returns the newest user message, not assistant text", () => {
    const messages = [
      message("user", "old listing"),
      message("assistant", "reply"),
      message("user", "pasted listing"),
      message("assistant", "thinking"),
    ];
    expect(latestUserText(messages)).toBe("pasted listing");
  });

  it("is empty without user messages", () => {
    expect(latestUserText([message("assistant", "hi")])).toBe("");
  });
});

describe("latestUserListing", () => {
  const pdf = {
    id: "u1",
    name: "listing.pdf",
    pages: 2,
    truncated: false,
    text: "# Senior Platform Engineer\n\nNorthwind Robotics is hiring.",
  };

  it("reads an attached PDF's text, not the question typed next to it", () => {
    const messages = [message("user", `Is this a fit?\n${pdfAttachmentBlock(pdf)}`)];
    expect(latestUserListing(messages)).toEqual({ text: pdf.text, pdfId: "u1" });
  });

  it("reads pasted text as before", () => {
    expect(latestUserListing([message("user", "pasted listing")])).toEqual({
      text: "pasted listing",
    });
  });
});
