import { type PostingInput, postingInputSchema, type SalaryPeriod } from "@copilot/shared";
import { htmlToText, httpUrl, num, plainMarkdown, regionList, str } from "../text";
import { type ActorBoard, daysSince, windowFor } from "./actor-source";
import { RESULT_EVENT, START_EVENT } from "./apify";
import { parseLinkedInSalary } from "./linkedin";

// Boards read through Apify Store actors (pay per result, proxies included). Inputs and output
// shapes were checked with one tiny live run each on 2026-11-10 (docs/verification.md). The
// screen sorts out on-site roles elsewhere, so searches stay broad; cheap boards take every
// search phrase in one run.

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const strings = (v: unknown, max = 100): string[] =>
  Array.isArray(v) ? v.flatMap((x) => (str(x, max) ? [str(x, max) as string] : [])) : [];

const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
/** "GB" → "United Kingdom"; anything else unchanged. */
const placeName = (place: string) => {
  if (!/^[A-Z]{2}$/.test(place)) return place;
  try {
    return countryNames.of(place) ?? place;
  } catch {
    return place;
  }
};

/**
 * A long country list ("EMEA" expanded to ~130 codes) restricts nothing useful and would be cut
 * at the posting's region cap, dropping the countries that matter: treat it as not stated.
 */
const broadOrList = (places: string[]) => (places.length > 50 ? [] : places);

const date = (v: unknown): Date | null => {
  const s = str(v, 40);
  if (!s) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** A stated yearly range from free text ("$120K - $180K"); hourly or unclear pay gives null. */
export function yearlyPay(text: string | null) {
  const pay = parseLinkedInSalary(text);
  if (pay.min === null || pay.max === null) return null;
  if (pay.period !== "year" && !(pay.period === null && pay.min >= 10_000)) return null;
  return { min: pay.min, max: pay.max, currency: pay.currency };
}

const workplace = (type: string | null): boolean | null => {
  const t = type?.toLowerCase() ?? "";
  if (/remote/.test(t)) return true;
  if (/on-?site|office|hybrid/.test(t)) return false;
  return null;
};

const posting = (fields: Omit<PostingInput, "salaryPeriod"> & { salaryPeriod?: SalaryPeriod }) => {
  const parsed = postingInputSchema.safeParse({
    ...fields,
    salaryPeriod: fields.salaryPeriod ?? null,
  });
  return parsed.success ? parsed.data : null;
};

const pricesOf = (perResult: number, start = 0) => ({
  [RESULT_EVENT]: perResult,
  [START_EVENT]: start,
});

// --- YC Work at a Startup ----------------------------------------------------------------------

/** The public YC jobs page of remote software roles (the board's whole remote engineering set). */
export const YC_REMOTE_JOBS_URL = "https://www.ycombinator.com/jobs/role/software-engineer/remote";

const AGO_MS: Record<string, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
  year: 365 * 86_400_000,
};

/**
 * "6 days" / "about 1 month" / "an hour" before `base`, else null. YC shows how long ago a job
 * was last active this way; its `datePosted` is the job's creation date, often months old for a
 * role that is still hiring.
 */
export function agoDate(text: string | null, base: Date | null): Date | null {
  if (!text || !base) return null;
  if (/less than a minute|just now/i.test(text)) return base;
  const match = text.match(/\b(\d+|an?)\s+(minute|hour|day|week|month|year)s?\b/i);
  if (!match?.[1] || !match[2]) return null;
  const count = /^\d+$/.test(match[1]) ? Number(match[1]) : 1;
  return new Date(base.getTime() - count * (AGO_MS[match[2].toLowerCase()] ?? 0));
}

/**
 * Applicant regions from a YC location ("SF, CA, US / Remote (US; CA)" → United States, Canada):
 * the places in the "Remote (…)" part, each by its last part ("New York, NY, US" → US). A bare
 * "Remote" states none.
 */
function ycRegions(location: string | null): string[] {
  const inner = location?.match(/Remote\s*\(([^)]*)\)/i)?.[1];
  if (!inner) return [];
  const places = inner
    .split(";")
    .map((part) => placeName(part.split(",").at(-1)?.trim() ?? ""))
    .filter(Boolean);
  return [...new Set(places)];
}

export function parseYcJob(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const apply = str(item.applyUrl, 2_000);
  // The numeric WaaS id (in the sign-up link) keeps postings stored under earlier actors matched.
  const waasId = apply ? decodeURIComponent(apply).match(/signup_job_id=(\d+)/)?.[1] : undefined;
  const id = waasId ?? str(item.jobId, 200);
  const url = waasId ? `https://www.workatastartup.com/jobs/${waasId}` : httpUrl(item.url);
  if (!id || !url) return null;
  const location = str(item.location);
  const remote = location ? /\bremote\b/i.test(location) : null;
  const salaryText = str(item.salaryRange, 200);
  const min = num(item.salaryMin);
  const max = num(item.salaryMax);
  // Only yearly pay as numbers ("$4K - $8K / monthly" stays text).
  const yearly = min !== null && min >= 10_000 && !salaryText?.includes("/");
  const html = typeof item.descriptionHtml === "string" ? item.descriptionHtml : "";
  return posting({
    source: "ycombinator",
    externalId: id,
    url,
    applyUrl: null,
    title: str(item.title) ?? "",
    company: str(item.companyName, 200) ?? "",
    location,
    remote,
    regions: remote ? ycRegions(location) : [],
    salaryMin: yearly ? min : null,
    salaryMax: yearly ? (max ?? min) : null,
    salaryCurrency: yearly ? str(item.salaryCurrency, 10) : null,
    salaryPeriod: yearly ? "year" : undefined,
    salaryText,
    seniority: null,
    employmentType: str(item.jobType, 100),
    postedAt: agoDate(str(item.postedAgo, 60), date(item.scrapedAt)) ?? date(item.datePosted),
    description: html
      ? htmlToText(html)
      : plainMarkdown(typeof item.description === "string" ? item.description : ""),
  });
}

/**
 * YC (`memo23/y-combinator-scraper`): one run reads the public remote software-engineering page
 * (about 20 jobs, the same ones every run), so it runs once a day and the phrases aren't sent.
 * $0.008 per run plus $0.001 per job.
 */
export const ycombinatorBoard: ActorBoard = {
  id: "ycombinator",
  actorId: "memo23/y-combinator-scraper",
  prices: pricesOf(0.001, 0.008),
  searches: ({ settings }) => [
    {
      label: "remote software engineering jobs",
      input: {
        startUrls: [YC_REMOTE_JOBS_URL],
        maxItems: settings.sources.ycombinator.limitPerSearch,
      },
    },
  ],
  parse: parseYcJob,
};

// --- Jobgether -------------------------------------------------------------------------------

export function parseJobgetherItem(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const id = str(item.offerId, 100);
  const url = httpUrl(item.canonicalUrl);
  if (!id || !url) return null;
  const remote = workplace(str(item.remoteScope, 40));
  // Country codes, country names and "New York (USA)" mixed: codes become names, repeats go.
  const places = [...new Set(strings(item.locations).map(placeName))];
  const min = num(item.salaryMin);
  const max = num(item.salaryMax);
  const period = str(item.salaryPeriod, 20)?.toLowerCase();
  const yearly = min !== null && period === "year";
  const currency = yearly ? str(item.salaryCurrency, 10) : null;
  const apply = httpUrl(item.applyUrl);
  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return posting({
    source: "jobgether",
    externalId: id,
    url,
    // Jobgether's own "auto-apply" page isn't the employer's form.
    applyUrl: apply && !/^https?:\/\/(www\.)?jobgether\.com\//i.test(apply) ? apply : null,
    title: str(item.title) ?? "",
    company: str(item.company, 200) ?? "",
    location: places.join(" / ").slice(0, 300) || (remote ? "Remote" : null),
    remote,
    regions: remote ? broadOrList(places) : [],
    salaryMin: yearly ? min : null,
    salaryMax: yearly ? (max ?? min) : null,
    salaryCurrency: currency,
    salaryPeriod: yearly ? "year" : undefined,
    salaryText:
      min !== null
        ? `${currency ?? str(item.salaryCurrency, 10) ?? ""} ${money(min)}${max ? `–${money(max)}` : ""}${period ? ` per ${period}` : ""}`.trim()
        : null,
    seniority: null,
    employmentType: strings(item.employmentTypes).join(", ") || null,
    postedAt: date(item.postedAt),
    description: plainMarkdown(typeof item.description === "string" ? item.description : ""),
  });
}

/**
 * Jobgether's own site search (`automation-lab/jobgether-remote-jobs-scraper`): remote jobs only,
 * one run per phrase with full details, posted within whole days since the last good run. $0.005
 * per run plus about $0.07 per 1,000 jobs. Since 2026-12-03 Jobgether answers it with an access
 * challenge (direct and through proxies), so it's only the fallback of `jobgetherBoard`.
 */
export const jobgetherSiteBoard: ActorBoard = {
  id: "jobgether",
  actorId: "automation-lab/jobgether-remote-jobs-scraper",
  // Its own event names (not Apify's default ones).
  prices: { start: 0.005, item: 0.000073 },
  // A search takes 5–25 s; a stalled start (no output after "System info") runs to the timeout.
  timeoutSecs: 90,
  retryStalledRuns: true,
  // It fails a search that matched nothing instead of returning no items: none in the window
  // ("no offers passed all requested filters"), or none at all (checked live 2026-11-16).
  emptyRunError: /no offers passed all requested filters|no matching jobgether offers were found/i,
  searches: ({ settings, since }) =>
    settings.queries.map((keyword) => ({
      label: `"${keyword}"`,
      input: {
        keyword,
        recencyDays: daysSince(since),
        includeDetails: true,
        maxItems: settings.sources.jobgether.limitPerSearch,
      },
    })),
  parse: parseJobgetherItem,
};

/** "144000-151000 USD" → a yearly range (Jobgether states no period; small figures aren't yearly). */
function inventoryPay(text: string | null) {
  const m = text?.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s+([A-Z]{3})$/);
  if (!m) return null;
  const min = Number(m[1]);
  const max = Number(m[2]);
  return min >= 10_000 && max >= min ? { min, max, currency: m[3] as string } : null;
}

/** One `nomad-agent/jobgether-scraper` row (schema `nomad-agent-job-row-v6`) as a posting. */
export function parseJobgetherInventoryItem(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const id = str(item.id, 100);
  const url = httpUrl(item.url);
  if (!id || !url) return null;
  const remote = workplace(str(item.workType, 40));
  // Where an applicant may live (codes), else where the job is.
  const codes = strings(item.applicantLocations);
  const places = [...new Set((codes.length ? codes : strings(item.locations)).map(placeName))];
  const salaryText = str(item.salary, 200);
  const pay = inventoryPay(salaryText);
  const html = typeof item.descriptionHtml === "string" ? item.descriptionHtml : "";
  const facts = obj(item.sourceFacts);
  return posting({
    source: "jobgether",
    externalId: id,
    url,
    applyUrl: null,
    title: str(item.title) ?? "",
    company: str(item.company, 200) ?? "",
    location: places.join(" / ").slice(0, 300) || (remote ? "Remote" : null),
    remote,
    regions: remote ? broadOrList(places) : [],
    salaryMin: pay?.min ?? null,
    salaryMax: pay?.max ?? null,
    salaryCurrency: pay?.currency ?? null,
    salaryPeriod: pay ? "year" : undefined,
    salaryText,
    seniority: str(facts.experienceLevel, 100),
    employmentType: strings(item.employmentTypes).join(", ") || null,
    postedAt: date(item.postedAt),
    description: html
      ? htmlToText(html)
      : plainMarkdown(typeof item.description === "string" ? item.description : ""),
  });
}

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? []);

/** The title holds every word of one search phrase ("Senior AI Engineer" for "AI Engineer"). */
export function titleMatchesPhrase(title: string, phrases: readonly string[]) {
  const have = words(title);
  return phrases.some((phrase) => {
    const want = [...words(phrase)];
    return want.length > 0 && want.every((w) => have.has(w));
  });
}

/**
 * Jobgether (`nomad-agent/jobgether-scraper`): a search over the actor's own stored copy of
 * Jobgether, so Jobgether's access challenge doesn't reach it. One run for every phrase, remote
 * only, posted within the hours since `since`; $0.0001 per job. Same offer ids as the site search
 * (its fallback). Its phrases match descriptions too (318 jobs in a day, 25 with a phrase in the
 * title, checked 2026-12-03), so only titles holding a phrase are kept, like the site search.
 * The actor's own repeat filter (`dedupe`) is off: a window asked again must come back whole.
 * It had a two-day outage on 2026-11-14 ("InventoryUnavailable"); the fallback covers that.
 */
export const jobgetherBoard: ActorBoard = {
  id: "jobgether",
  actorId: "nomad-agent/jobgether-scraper",
  prices: pricesOf(0.0001, 0.00005),
  timeoutSecs: 180,
  searches: ({ settings, since }) => [
    {
      label: "all phrases",
      input: {
        schemaVersion: "nomad-agent-simple-inventory-search-v2",
        queries: settings.queries,
        locationTypes: ["remote"],
        postedWithin: `${Math.max(1, Math.ceil((Date.now() - since.getTime()) / 3_600_000))}h`,
        // Every phrase's share in one run (the actor's limit is 3,000).
        maxItems: Math.min(
          3_000,
          settings.sources.jobgether.limitPerSearch * settings.queries.length,
        ),
        dedupe: { enabled: false, key: "" },
      },
    },
  ],
  parse: parseJobgetherInventoryItem,
  keep: (posting, { settings }) => titleMatchesPhrase(posting.title, settings.queries),
  fallback: jobgetherSiteBoard,
};

// --- Dice ------------------------------------------------------------------------------------

export function parseDiceItem(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const id = str(item.jobId, 100) ?? str(item.id, 100);
  const url = httpUrl(item.detailsPageUrl) ?? httpUrl(item.url);
  // A "direct-apply" job has no Dice page: the actor sends only the search summary, and the link
  // goes to an ad network's job search (checked Dec 2026), so nothing can show the posting.
  if (!id || !url || url.includes("dice.com/direct-apply/")) return null;
  const setting = str(item.workSetting, 40) ?? strings(item.workplaceTypes).join(", ");
  const remote = item.isRemote === true ? true : workplace(setting);
  const location = str(item.location) ?? str(obj(item.jobLocation).displayName);
  const html = typeof item.description_html === "string" ? item.description_html : "";
  const text = typeof item.description_text === "string" ? item.description_text : "";
  return posting({
    source: "dice",
    externalId: id,
    url,
    applyUrl: null,
    title: str(item.title) ?? "",
    company: str(item.companyName, 200) ?? str(item.company, 200) ?? "",
    location: location ?? (remote ? "Remote" : null),
    remote,
    regions: [],
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    // Dice pay is free text with mixed periods ("USD 9,719.00 per month"): kept as text only.
    salaryText: str(item.salary, 200),
    seniority: null,
    employmentType: str(item.employmentType, 100),
    postedAt: date(item.postedDate) ?? date(item.firstActiveDate),
    description: html
      ? htmlToText(html)
      : plainMarkdown(text || (typeof item.summary === "string" ? item.summary : "")),
  });
}

export const diceBoard: ActorBoard = {
  id: "dice",
  actorId: "shahidirfan/Dice-Job-Scraper",
  prices: pricesOf(0.001, 0.005),
  searches: ({ settings, since, backfill }) =>
    settings.queries.map((keyword) => ({
      label: `"${keyword}"`,
      input: {
        keyword,
        // The actor dropped "30d" (Dec 2026): a backfill asks for any date, capped by the limit.
        posted_date: { 1: "24h", 3: "3d", 7: "7d", 30: "all" }[
          windowFor(since, backfill ? [1, 3, 7, 30] : [1, 3, 7])
        ],
        includeRemote: true,
        results_wanted: settings.sources.dice.limitPerSearch,
      },
    })),
  parse: parseDiceItem,
};

// --- Built In --------------------------------------------------------------------------------

export function parseBuiltInItem(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const id = str(String(item.jobId ?? ""), 50);
  const url = httpUrl(item.jobUrl);
  if (!id || !url) return null;
  // `isRemote` is also true on hybrid roles: the workplace type decides.
  const remote = workplace(str(item.workplaceType, 40));
  const location = str(item.location);
  const min = num(item.salaryMin);
  const max = num(item.salaryMax);
  const yearly = str(item.salaryPeriod, 20)?.toLowerCase() === "year";
  const html = typeof item.descriptionHtml === "string" ? item.descriptionHtml : "";
  return posting({
    source: "builtin",
    externalId: id,
    url,
    applyUrl: httpUrl(item.applyUrl),
    title: str(item.title) ?? "",
    company: str(item.company, 200) ?? "",
    location: remote && location ? `Remote (${location})` : (location ?? null),
    remote,
    regions: remote ? regionList(location?.replace(/;/g, ",")) : [],
    // Currency is often missing (even for CAD), so the salary floor can't misjudge it.
    salaryMin: yearly ? min : null,
    salaryMax: yearly ? (max ?? min) : null,
    salaryCurrency: yearly ? str(item.salaryCurrency, 10) : null,
    salaryPeriod: yearly && min !== null ? "year" : undefined,
    salaryText: str(item.salaryText, 200),
    seniority: str(item.experienceLevel, 100),
    employmentType: str(item.employmentType, 100),
    postedAt: date(item.postedDate),
    description: html
      ? htmlToText(html)
      : plainMarkdown(typeof item.description === "string" ? item.description : ""),
  });
}

export const builtInBoard: ActorBoard = {
  id: "builtin",
  actorId: "solidcode/builtin-scraper",
  prices: pricesOf(0.00107, 0.00005),
  // One run reads every phrase in turn (25 each, with descriptions): 11 phrases ran into the
  // default 5 min in about half the runs (Nov 2026). The source's 20 min limit still caps it.
  timeoutSecs: 600,
  searches: ({ settings, since, backfill }) => [
    {
      label: "all phrases",
      input: {
        searchQueries: settings.queries,
        postedWithinDays: String(windowFor(since, backfill ? [1, 3, 7, 30] : [1, 3, 7])),
        maxResultsPerQuery: settings.sources.builtin.limitPerSearch,
        // Loose (hybrid roles still come back), but it drops most on-site ones we'd screen out.
        remoteMode: "remote",
        fetchDescription: true,
      },
    },
  ],
  parse: parseBuiltInItem,
};

// --- Wellfound -------------------------------------------------------------------------------

export function parseWellfoundItem(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const id = str(String(item.id ?? ""), 50);
  const url = httpUrl(item.url);
  if (!id || !/^\d+$/.test(id) || !url) return null;
  const salary = obj(item.base_salary);
  const yearly = str(salary.unit, 20)?.toUpperCase() === "YEAR";
  const min = yearly ? num(salary.min_value) : null;
  const max = yearly ? num(salary.max_value) : null;
  const remote = typeof item.remote === "boolean" ? item.remote : null;
  const places = strings(item.location_names);
  const started = num(item.live_start_at);
  return posting({
    source: "wellfound",
    externalId: id,
    url,
    applyUrl: null,
    title: str(item.title) ?? "",
    company: str(item.company_name, 200) ?? "",
    location: places.join(", ").slice(0, 300) || (remote ? "Remote" : null),
    remote,
    // Location names on remote roles are unreliable; only the accepted-from list restricts.
    regions: remote ? strings(item.accepted_remote_location_names).slice(0, 100) : [],
    salaryMin: min,
    salaryMax: max ?? min,
    salaryCurrency: min !== null ? str(salary.currency, 10) : null,
    salaryPeriod: min !== null ? "year" : undefined,
    salaryText: str(item.compensation, 200),
    seniority: null,
    employmentType: str(item.job_type, 100),
    postedAt: started ? new Date(started * 1000) : null,
    description: plainMarkdown(typeof item.description === "string" ? item.description : ""),
  });
}

export const wellfoundBoard: ActorBoard = {
  id: "wellfound",
  actorId: "clearpath/wellfound-api-ppe",
  prices: pricesOf(0.0028, 0.00005),
  // Full details read each job's page (~30 per role page): more than the default 5 min allows.
  timeoutSecs: 600,
  // No result limit: one page (~30 jobs) per role page, and the spend cap stops it.
  searches: ({ settings }) => [
    {
      label: "role pages",
      input: {
        urls: settings.sources.wellfound.roles.map((r) => `https://wellfound.com/role/r/${r}`),
        pageLimit: 1,
        // Since Dec 2026 the actor sends list summaries without descriptions unless this is off;
        // the price per job is the same.
        liteMode: false,
        onlyRemoteJobs: true,
      },
    },
  ],
  parse: parseWellfoundItem,
};

// --- HiringCafe ------------------------------------------------------------------------------

/** Some descriptions arrive URL-encoded (`%3Cp%3E…`). */
const decoded = (text: string) => {
  if (!/^%3C/i.test(text.trim())) return text;
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export function parseHiringCafeItem(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const info = obj(item.job_information);
  const data = obj(item.v5_processed_job_data);
  const id = str(item.id, 200);
  const requisition = str(item.requisition_id, 100);
  if (!id || !requisition || !/^[\w-]+$/.test(requisition)) return null;
  // HiringCafe's own pinned posts carry no description (a single space).
  if (item.source === "hiring_cafe_pin") return null;
  const remote = workplace(str(data.workplace_type, 40));
  const min = num(data.yearly_min_compensation);
  const max = num(data.yearly_max_compensation);
  const currency = str(data.listed_compensation_currency, 10);
  const html = typeof info.description === "string" ? decoded(info.description) : "";
  const text = typeof item.descriptionText === "string" ? decoded(item.descriptionText) : "";
  const location = str(data.formatted_workplace_location);
  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return posting({
    source: "hiringcafe",
    externalId: id,
    url: `https://hiringcafe.com/job/${requisition}`,
    applyUrl: httpUrl(item.apply_url),
    title: str(info.title) ?? str(data.core_job_title) ?? "",
    company: str(data.company_name, 200) ?? str(obj(item.enriched_company_data).name, 200) ?? "",
    location: location ?? (remote ? "Remote" : null),
    remote,
    regions:
      remote && data.is_workplace_worldwide_ok === true
        ? ["Worldwide"]
        : remote
          ? strings(data.workplace_countries).map(placeName).slice(0, 100)
          : [],
    salaryMin: min,
    salaryMax: max ?? min,
    salaryCurrency: min !== null ? currency : null,
    salaryPeriod: min !== null ? "year" : undefined,
    salaryText:
      min !== null
        ? `${currency ?? ""} ${money(min)}${max ? `–${money(max)}` : ""} per year`.trim()
        : null,
    seniority: str(data.seniority_level, 100),
    employmentType: strings(data.commitment).join(", ") || null,
    postedAt: date(data.estimated_publish_date),
    description: html
      ? htmlToText(html)
      : text
        ? htmlToText(text)
        : plainMarkdown(
            typeof data.requirements_summary === "string" ? data.requirements_summary : "",
          ),
  });
}

export const hiringCafeBoard: ActorBoard = {
  id: "hiringcafe",
  actorId: "memo23/apify-hiring-cafe-scraper",
  prices: pricesOf(0.00125, 0.005),
  // A phrase takes ~30 s (Dec 2026; 2.5–4 min in Nov). Some runs stall with no items until the
  // timeout ("Tech Lead", 2026-12-03: 10 min, 0 items): cut short and run once more.
  timeoutSecs: 240,
  retryStalledRuns: true,
  concurrency: 2,
  searches: ({ settings, since }) =>
    settings.queries.map((keyword) => ({
      label: `"${keyword}"`,
      input: {
        keyword,
        workplaceType: "Remote",
        dateFetchedPastNDays: daysSince(since),
        sortBy: "date",
        maxItems: settings.sources.hiringcafe.limitPerSearch,
        enrichDescription: true,
      },
    })),
  parse: parseHiringCafeItem,
};

// --- Company career sites (Fantastic.jobs ATS feed) ---------------------------------------

const ARRANGEMENT_REMOTE: Record<string, boolean> = {
  "Remote Solely": true,
  "Remote OK": true,
  Hybrid: false,
  "On-site": false,
};
const UNIT_PERIOD: Record<string, SalaryPeriod> = {
  HOUR: "hour",
  DAY: "day",
  WEEK: "week",
  MONTH: "month",
  YEAR: "year",
};
/** Feed dates carry no zone ("2026-11-10T11:55:40.183"); they are UTC. */
const utcDate = (v: unknown) => {
  const s = str(v, 40);
  return date(s && /T[\d:.]+$/.test(s) ? `${s}Z` : s);
};

export function parseCareerSiteItem(raw: unknown): PostingInput | null {
  const item = obj(raw);
  const id = typeof item.id === "number" ? String(item.id) : str(item.id, 40);
  const url = httpUrl(item.url);
  if (!id || !/^\d+$/.test(id) || !url) return null;
  const arrangement = str(item.ai_work_arrangement, 40);
  const remote = arrangement ? (ARRANGEMENT_REMOTE[arrangement] ?? null) : null;
  // `*_normalized` replaced `*_derived` on 2026-12-07; the old names go on 2027-02-22.
  const firstNonEmpty = (...lists: string[][]) => lists.find((l) => l.length > 0) ?? [];
  const places = firstNonEmpty(
    strings(item.locations_normalized),
    strings(item.locations_derived),
  ).slice(0, 5);
  const regions = remote
    ? broadOrList(
        firstNonEmpty(
          strings(item.ai_remote_location_normalized),
          strings(item.ai_remote_location_derived),
          strings(item.ai_remote_location),
        ),
      ).slice(0, 100)
    : [];
  const min = num(item.ai_salary_min_value) ?? num(item.ai_salary_value);
  const max = num(item.ai_salary_max_value) ?? min;
  const currency = str(item.ai_salary_currency, 10);
  const period = UNIT_PERIOD[str(item.ai_salary_unit_text, 10) ?? ""];
  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const experience = str(item.ai_experience_level, 10);
  return posting({
    source: "careersites",
    externalId: id,
    url,
    applyUrl: url,
    title: str(item.title) ?? "",
    company: str(item.organization, 200) ?? "",
    location:
      remote && regions.length > 0
        ? `Remote (${regions.slice(0, 5).join(", ")})`
        : places.join("; ") || (remote ? "Remote" : null),
    remote,
    regions,
    salaryMin: min !== null && period ? min : null,
    salaryMax: min !== null && period ? max : null,
    salaryCurrency: min !== null && period ? currency : null,
    salaryPeriod: min !== null ? period : undefined,
    salaryText:
      min !== null && period
        ? `${currency ?? ""} ${money(min)}${max && max !== min ? `–${money(max)}` : ""} per ${period}`.trim()
        : null,
    seniority: experience ? `${experience} years` : null,
    employmentType: strings(item.ai_employment_type).join(", ") || null,
    postedAt: utcDate(item.date_posted),
    description: plainMarkdown(
      typeof item.description_text === "string" ? item.description_text : "",
    ),
  });
}

/**
 * Every active remote job whose title matches a phrase, newest first. No "since" input, so a run
 * re-reads (and pays for) the last few days; known postings only count as seen. Agencies and
 * Jobgether's own reposts (a source of its own) are left out.
 */
export const careerSitesBoard: ActorBoard = {
  id: "careersites",
  actorId: "fantastic-jobs/career-site-job-listing-feed",
  prices: pricesOf(0.002, 0.001),
  onePerTitle: true,
  searches: ({ settings }) => [
    {
      label: "all phrases",
      input: {
        limit: settings.sources.careersites.limit,
        titleSearch: settings.queries,
        titleExclusionSearch: settings.titleExclude,
        organizationExclusionSearch: ["Jobgether", ...settings.blockedCompanies],
        aiWorkArrangementFilter: ["Remote OK", "Remote Solely"],
        removeAgency: true,
        descriptionType: "text",
      },
    },
  ],
  parse: parseCareerSiteItem,
};

export const ACTOR_BOARDS = [
  ycombinatorBoard,
  jobgetherBoard,
  diceBoard,
  builtInBoard,
  wellfoundBoard,
  hiringCafeBoard,
  careerSitesBoard,
] as const;
