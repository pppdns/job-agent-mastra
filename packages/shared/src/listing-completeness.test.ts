import { describe, expect, it } from "vitest";
import { listingComplete, MIN_PAGE_WORDS, wordCount } from "./listing-completeness";

describe("listingComplete", () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

  it("trusts pages ingest read from a URL: they were saved only once complete", () => {
    expect(listingComplete({ provider: "tavily", content: "short" })).toBe(true);
    expect(listingComplete({ provider: "firecrawl", content: "short" })).toBe(true);
  });

  it("needs MIN_PAGE_WORDS words for pasted text, PDFs and discovery postings", () => {
    expect(wordCount(words(MIN_PAGE_WORDS))).toBe(MIN_PAGE_WORDS);
    expect(listingComplete({ provider: "user", content: words(MIN_PAGE_WORDS) })).toBe(true);
    expect(listingComplete({ provider: "user", content: words(MIN_PAGE_WORDS - 1) })).toBe(false);
    expect(listingComplete({ provider: "linkedin", content: words(20) })).toBe(false);
  });
});
