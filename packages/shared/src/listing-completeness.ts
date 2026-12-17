// The word-count rule ingest applies before saving a page or pasted text. A stored source's full
// judgement (stubs, empty sections, chrome) is `readListing` in listing-quality.ts.

/** Fewest words a generic page or pasted text needs to count as a full listing. */
export const MIN_PAGE_WORDS = 150;

export const wordCount = (text: string) => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
