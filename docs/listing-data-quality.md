# Listing data quality review (2026-12-17)

How clean and usable is the listing text we store (`app_sources.content`), now that the CV generator imports it through `/api/export/jobs/<id>` (the latest listing source, verbatim)? Read-only review of a production copy: 32,295 jobs, 42,809 sources, with a closer look at every job in the user's pipeline (shortlisted and later). Fixed so far: see [Status](#status).

**Summary:** discovery boards give clean, complete text for most jobs (LinkedIn, Himalayas, Jobgether, Built In, We Work Remotely, career sites: 0–2% short). The problems are concentrated: a few boards deliver stubs or broken encoding, "latest source wins" lets a stub replace a full posting, and pages the chat reads from a URL are stored as the whole web page. Pipeline jobs are disproportionately chat-ingested, so they get the noisiest text.

## Findings, worst first

### 1. A later stub replaces a full listing

`latestListingSource` takes the newest listing source. When a job is seen again on a board that sends only part of the posting, that partial copy becomes "the listing" for the job page, assessments and the export, although the full posting is stored right next to it. Example: a job with a 4,789-char LinkedIn posting, then a 968-char NoDesk copy three days later that holds only the company's "About us" paragraph; everything now reads the paragraph.

- 27 jobs where the latest source has < 150 body words while an earlier one is full (NoDesk 10, LinkedIn 7, HiringCafe 4, Wellfound 4, Dice 2). This undercounts: the snapshot header (`Company:`, `Location:`, …) adds ~15 words, which pushes stubs like the example over the line.
- Fix idea: pick the *best* listing source, not the latest (most body words among recent ones, or prefer full sources over known-stub boards), in one place (`latestListingSource`) so the job page, assessments, triage and the export agree.

### 2. Some boards deliver stubs

Share of sources with < 150 words of description:

| Board | Sources | Median chars | < 150 words | What's wrong |
| --- | ---: | ---: | ---: | --- |
| NoDesk | 126 | 782 | 87% | Only the first paragraph (usually the company intro), never the role |
| Wellfound | 125 | 2,297 | 47% | Many are header only, empty description |
| Dice | 1,227 | 3,881 | 14% | Cut off mid-sentence ("…is root") |
| HiringCafe | 653 | 6,693 | 8% | |
| Everything else | | 3,800–7,100 | 0–3% | Fine |

406 jobs have no listing source with ≥ 150 words at all.

- Fix ideas: don't let a stub become a job's listing source (see 1); for NoDesk/Wellfound, follow the posting's apply URL to the employer's ATS (already done for career-sites jobs) or drop the board; mark stub sources so the UI and the export say "partial".

### 3. `complete` counts the snapshot header

`listingComplete` (`@copilot/shared`) counts every word of a discovery snapshot, header lines included, so a 140-word stub plus its header passes the 150-word rule. The export then tells the CV generator the posting is complete. Fix: count only the description (the text after the snapshot header) for `board` / career-sites sources.

### 4. Pages read from a URL are stored as the whole page

Chat ingest (Tavily/Firecrawl) stores the provider's markdown verbatim; `listing.ts` parses the description for the completeness check but the stored `content` keeps everything:

- LinkedIn pages (`linkedin/tavily`, 46 sources): median **32,400 chars**, every one with links. The posting is a fraction of it; the rest is sign-in prompts ("Join or sign in…" ×13), cookie notices, and ~20 "Similar jobs" cards with tracking URLs.
- Employer/ATS pages (`web/*`, `ats/*`): 60–100% contain links and images. Seen: Workday cookie banners, "Skip to main content", social links and footers, and label/value pairs glued together ("locationsBudapest, Hungary"); an ATS application form (upload fields, tax-residency question, privacy notice, "Powered by") stored as part of the posting.
- **Notion-hosted listings lose their content:** the role's toggle sections ("What you'll do", "Required skills") are collapsed on the page, so only the headings were stored, while the page still passes the word count on its intro and contact text.
- Pipeline jobs are mostly chat-ingested (a URL or PDF the user pasted), so the jobs that matter most get this text.
- Fix ideas: store the cleaned listing (`parseLinkedIn` / `parseGenericPage` output: title, company, location, description) instead of, or next to, the raw page; strip images, nav/cookie/footer blocks and link targets; use Firecrawl's `onlyMainContent` / `excludeTags`; for Notion, ask Firecrawl to expand toggles (actions) or flag "headings without content" as incomplete.

### 5. Chat-ingested jobs miss company and location

Of 74 chat-ingested jobs, 41 have no company, 45 no location, 5 no title (discovery jobs: 0 / 61 / 0 of 32,221). The company then sits in the title instead ("Senior Software Engineer | Acme", "Acme \| Product AI Engineer", with a markdown escape left in), so company pages, research and the export's `company` field are empty. Fix ideas: take company and location from the parsed page (ATS keys already name the company, `og:site_name`, the "at Acme" pattern), and unescape markdown in titles.

### 6. RemoteOK: broken encoding and an anti-bot line

- 519 of 747 RemoteOK postings (70%) have UTF-8 read as Latin-1 ("PokÃ©mon", "careerâanywhere"). Other boards are clean (the few hits elsewhere are real French/Portuguese accents).
- Every RemoteOK posting ends with the board's "Please mention the word **X** and tag … when applying" line; the tag is a per-scraper token, not part of the job.
- All of its markdown is escaped (`\*\*SMARTEST\*\*`), so bold shows as literal backslashes and asterisks.
- Fix: repair the encoding in the RemoteOK adapter (decode as UTF-8, or `ftfy`-style repair), strip the anti-bot line, unescape markdown.

### 7. Smaller formatting issues

- Jobgether (26%): paragraph breaks lost, so sentences run together ("…ERP platform.As a senior leader…"); also `\~` escapes.
- Markdown escapes (`\-`, `\.`, `\~`, `\*`) in 17–42% of We Work Remotely, Built In, Y Combinator, HiringCafe, Dice and LinkedIn postings; harmless when rendered, noisy as plain text (LLM prompts, the CV generator).
- Locations: 2,595 jobs read "Budapest, Budapest, Hungary" (city repeated as region); 383 are over 80 chars, up to 300 (Himalayas lists every allowed country, with flag emoji).
- Duplicate snapshots: 4,658 jobs have more than one source from the same board, often a few characters apart (re-crawled or reposted). Harmless for display, but they bloat the table and the "Seen on" list.

## Fine as is

- LinkedIn via Apify (35,157 sources, 82% of all): median 5,220 chars, 1% short, no HTML, entities or images. The main source is in good shape.
- Career-sites (ATS) postings: clean text, no escapes.
- No raw HTML tags or HTML entities anywhere worth mentioning (< 1%).

## Suggested order

1. Pick the best listing source instead of the latest (1), and count description words only (3): small, in `@copilot/db` / `@copilot/shared`, fixes the export, the job page and assessments at once.
2. Store cleaned text for chat-ingested pages and fill company/location from the page (4, 5): the pipeline jobs.
3. RemoteOK encoding and anti-bot line (6); NoDesk/Wellfound stubs (2).
4. Markdown unescaping, location tidy-up, duplicate snapshots (7).

Method: `app_*` tables copied from the Fly volume into a local file (read-only on the live database), then counted with SQL and Python; stub = < 150 words of description; mojibake = byte sequences like `Ã©`, `â€`.

## Status

Done (2026-12-17), in `readListing` (`packages/shared/src/listing-quality.ts`) and `bestListingSource` (`@copilot/db`), tuned on the same production copy:

- **1 and 3:** a job's listing is the newest *complete* source, else the one with the most words; completeness counts description words only (not the snapshot header), and also fails on a company intro alone (short prose without role words) and on empty role sections. Used by the job page, assessments, triage, facts and the CV export.
- **2:** stubs are marked (`quality.issues: ["stub"]`), the job page warns above the listing, and the export sends `complete: false`. Of 42,753 listing sources, 777 are now incomplete: NoDesk 118/126, Wellfound 59/125, Dice 176/1,227, HiringCafe 52, LinkedIn 328/35,157 (< 1%); empty role sections on exactly 5 pages (Notion, Clera ×2, Jobgether, an ATS page).
- **4 (read side):** page reads are cleaned when read: LinkedIn pages parsed like ingest does (a 37,500-char page becomes 7,400), other pages lose images, link targets, cookie banners, navigation, application forms, share boxes, footers and "similar jobs" lists. Stored content stays raw (provenance); the job page still shows it verbatim.
- **6:** encoding repaired when read (also double-encoded text); RemoteOK's anti-bot line removed. 1 source still garbled.

- **2 (sources):** the stub boards were checked against their raw items (`app_raw_items`). Wellfound's actor stopped sending descriptions on 2026-12-01 (a new `liteMode` input, on by default): now turned off. NoDesk's RSS has only the opening: each job page's schema.org `JobPosting` description is read instead (free). Dice "direct-apply" jobs have only the 75-word search summary and link to an ad network: dropped. HiringCafe's pinned posts have no description: dropped (its other misses came from the actor in late November and have mostly stopped). LinkedIn's < 1% are genuinely short postings. Stored ones were backfilled once (2026-12-17): of 143 NoDesk/Wellfound jobs without a complete listing, 131 got a new board snapshot built by the same code as discovery (`postingSnapshot`, `addSource`; the posting's description updated too), which `bestListingSource` now prefers. 9 Wellfound jobs are gone from the board and 3 postings are genuinely short. Volume snapshot taken first.

Still open: 5 (company/location of chat-ingested jobs), markdown escapes and location tidy-up (7), and sending the cleaned text to the model instead of the raw page.
