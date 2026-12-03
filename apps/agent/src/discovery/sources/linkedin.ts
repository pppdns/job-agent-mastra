import {
  type PostingInput,
  postingInputSchema,
  type SalaryPeriod,
  type SearchSettings,
} from "@copilot/shared";
import { htmlToText, httpUrl, plainMarkdown, str } from "../text";
import type { FetchContext, JobSource } from "../types";
import { createActorSource } from "./actor-source";
import { type ActorPrices, type ApifyRunner, RESULT_EVENT, START_EVENT } from "./apify";

// LinkedIn via the Apify actor `valig/linkedin-jobs-scraper` (pay per result; guest job search).
// LinkedIn's guest data has no reliable remote flag (the workplace URL filter is ignored), so
// remote stays unknown unless the location says so: the screen passes it and triage reads the
// description. Searches run three at a time until the source's per-run cap is spent.

export const LINKEDIN_ACTOR = "valig/linkedin-jobs-scraper";

/** Bronze-tier event prices (Apify, 2026-11-10); only used when a run doesn't report its cost. */
export const LINKEDIN_PRICES: ActorPrices = { [RESULT_EVENT]: 0.00036, [START_EVENT]: 0.0009 };

const BACKFILL_LIMIT_FACTOR = 4;
/** A backfill may spend this many times a paid source's per-run cap. */
export const BACKFILL_USD_FACTOR = 4;
/** Known ids sent as `skipJobId`, so re-asking a window (after a partial run) isn't billed. */
const MAX_SKIP_IDS = 3_000;
const HOUR_MS = 3_600_000;
/**
 * Gaps up to this many hours still read the past day, so one missed schedule fire (24 h since
 * the last good run plus the 1 h overlap) doesn't widen it to a week: a one-week search takes
 * about 4–5 min instead of under 1 (2026-11-18, which started a two-week run of partial runs).
 */
const DAY_WINDOW_HOURS = 26;
/** Searches at a time: 33 (11 phrases × 3 places) one by one didn't fit the 20 min source limit. */
const CONCURRENCY = 3;

/**
 * LinkedIn's posting-age filter covering `since`. Only a backfill may ask for the past month:
 * LinkedIn has no 14-day window, and paying for a month of results the age screen then drops
 * (measured: about a third of a first run) isn't worth it. A long gap without a backfill reads
 * the past week.
 */
export function datePostedFor(since: Date, backfill: boolean, now: Date = new Date()): string {
  const hours = (now.getTime() - since.getTime()) / HOUR_MS;
  if (hours <= DAY_WINDOW_HOURS) return "r86400";
  if (hours <= 24 * 7 || !backfill) return "r604800";
  return "r2592000";
}

export type LinkedInSearch = {
  keywords: string;
  location: string;
  datePosted: string;
  limit: number;
  titleExclude: string[];
  skipJobId: string[];
};

/** A search's label (failures, progress, `searchSince`). */
export const linkedInLabel = (search: Pick<LinkedInSearch, "keywords" | "location">) =>
  `"${search.keywords}" in ${search.location}`;

/** One actor input per query × location, each with the posting window of its own `since`. */
export function linkedInSearches(
  settings: SearchSettings,
  context: Pick<FetchContext, "since" | "searchSince" | "backfill" | "knownIds">,
  now: Date = new Date(),
): LinkedInSearch[] {
  const { locations, limitPerSearch } = settings.sources.linkedin;
  const limit = Math.min(500, limitPerSearch * (context.backfill ? BACKFILL_LIMIT_FACTOR : 1));
  return settings.queries.flatMap((keywords) =>
    locations.map((location) => ({
      keywords,
      location,
      datePosted: datePostedFor(
        context.searchSince?.[linkedInLabel({ keywords, location })] ?? context.since,
        context.backfill,
        now,
      ),
      limit,
      titleExclude: settings.titleExclude,
      skipJobId: context.knownIds.slice(0, MAX_SKIP_IDS),
    })),
  );
}

/** Per-run spend cap of the LinkedIn source (raised for a backfill). */
export const linkedInMaxUsd = (settings: SearchSettings, backfill: boolean) =>
  settings.sources.linkedin.maxUsdPerRun * (backfill ? BACKFILL_USD_FACTOR : 1);

const CURRENCIES: Record<string, string> = { "€": "EUR", $: "USD", "£": "GBP", "₹": "INR" };
const PERIODS: Record<string, SalaryPeriod> = {
  yr: "year",
  year: "year",
  mo: "month",
  month: "month",
  wk: "week",
  week: "week",
  day: "day",
  hr: "hour",
  hour: "hour",
};

/** "€65,000.00/yr - €130,000.00/yr" → range, currency and period. */
export function parseLinkedInSalary(text: string | null) {
  const empty = { min: null, max: null, currency: null, period: null } as const;
  if (!text) return empty;
  const amounts = [...text.matchAll(/([€$£₹]|[A-Z]{3})\s?([\d,]+(?:\.\d+)?)\s*(K)?/g)];
  if (amounts.length === 0) return empty;
  const values = amounts.map((m) => Number((m[2] ?? "").replace(/,/g, "")) * (m[3] ? 1_000 : 1));
  const symbol = amounts[0]?.[1] ?? "";
  const period = PERIODS[text.match(/\/\s*([a-z]+)/i)?.[1]?.toLowerCase() ?? ""] ?? null;
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    currency: CURRENCIES[symbol] ?? (symbol.length === 3 ? symbol : null),
    period,
  };
}

/** One actor dataset item as a posting, or null when it lacks what a posting needs. */
export function parseLinkedInItem(raw: unknown): PostingInput | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const id = str(item.id, 50);
  if (!id || !/^\d+$/.test(id)) return null;
  const salaryText = str(item.salary, 200);
  const salary = parseLinkedInSalary(salaryText);
  const location = str(item.location);
  const posted = str(item.postedDate);
  const postedAt = posted ? new Date(posted) : null;
  const html = typeof item.descriptionHtml === "string" ? item.descriptionHtml : "";
  const text = typeof item.description === "string" ? item.description : "";
  const parsed = postingInputSchema.safeParse({
    source: "linkedin",
    externalId: id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    applyUrl: httpUrl(item.applyUrl),
    title: str(item.title),
    company: str(item.companyName, 200),
    location,
    remote: location && /\bremote\b/i.test(location) ? true : null,
    regions: [],
    salaryMin: salary.min,
    salaryMax: salary.max,
    salaryCurrency: salary.currency,
    salaryPeriod: salary.period,
    salaryText,
    seniority: str(item.experienceLevel, 100),
    employmentType: str(item.contractType, 100),
    postedAt: postedAt && !Number.isNaN(postedAt.getTime()) ? postedAt : null,
    description: html ? htmlToText(html) : plainMarkdown(text),
  });
  return parsed.success ? parsed.data : null;
}

export function createLinkedInSource(runActor: ApifyRunner | null): JobSource {
  return createActorSource(
    {
      id: "linkedin",
      actorId: LINKEDIN_ACTOR,
      prices: LINKEDIN_PRICES,
      concurrency: CONCURRENCY,
      searches: (context) =>
        linkedInSearches(context.settings, context).map((search) => ({
          label: linkedInLabel(search),
          input: search,
        })),
      parse: parseLinkedInItem,
    },
    runActor,
  );
}
