// The listing parser lives in @copilot/shared (`listing-page.ts`) so the web app's export and
// job page parse stored pages the same way ingest does. Re-exported here for the ingest code.
export {
  type Completeness,
  canonicalLinkedInUrl,
  cleanMarkdown,
  isLinkedInHost,
  type ListingFields,
  linkedInJobId,
  MAX_DESCRIPTION_CHARS,
  MIN_LINKEDIN_DESCRIPTION_WORDS,
  MIN_PAGE_WORDS,
  matchesIdentity,
  type ParsedPage,
  parseGenericPage,
  parseLinkedInPage,
  parseStoredListing,
  wordCount,
} from "@copilot/shared";
