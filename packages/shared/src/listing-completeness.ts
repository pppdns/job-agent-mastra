// Whether a stored listing snapshot holds the whole posting. Shared by ingest (which applies it
// before saving) and the web app's job export (which reports it for a stored source).

/** Fewest words a generic page or pasted text needs to count as a full listing. */
export const MIN_PAGE_WORDS = 150;

export const wordCount = (text: string) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/**
 * Ingest saves a page read from a URL (Tavily, Firecrawl) only once it passed the completeness
 * rules, so those are complete. Pasted text, attached PDFs and discovery postings are saved as
 * they come: they count as complete from `MIN_PAGE_WORDS` words.
 */
export function listingComplete(source: { provider: string; content: string }): boolean {
  if (source.provider === "tavily" || source.provider === "firecrawl") return true;
  return wordCount(source.content) >= MIN_PAGE_WORDS;
}
