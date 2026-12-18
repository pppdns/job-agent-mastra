import { JOB_STATUS_LABELS, type TagKind, tagChoices } from "@copilot/shared";

// URL state of /jobs: tab, search, sort, filters and page. Filtering, ordering and counting
// happen in SQL (`listJobsPage`, `jobTabCounts`, `jobListFacets` in @copilot/db).

export const JOB_SORTS = { latest: "Latest", fit: "Best fit" } as const;
export type JobSort = keyof typeof JOB_SORTS;

/** Rows per page. */
export const JOBS_PAGE_SIZE = 50;

/**
 * Status tabs on /jobs, New (the default) first: active = everything not archived; screened =
 * what discovery hid.
 */
export const JOB_TABS = [
  "new",
  "seen",
  "shortlisted",
  "to_apply",
  "applied",
  "interviewing",
  "offer",
  "active",
  "archived",
  "screened",
] as const;
export type JobTab = (typeof JOB_TABS)[number];

export const JOB_TAB_LABELS: Record<JobTab, string> = {
  active: "Active",
  archived: "Archived",
  screened: "Screened out",
  ...JOB_STATUS_LABELS,
};

/** The default tab: the inbox of jobs the user hasn't sorted yet. */
export const DEFAULT_JOB_TAB: JobTab = "new";

/** New (the inbox) and Seen (the reserve): best first. Everything else: latest first. */
export const defaultSort = (tab: JobTab): JobSort =>
  tab === "new" || tab === "seen" ? "fit" : "latest";

export const MIN_SCORE_OPTIONS = [60, 75, 90] as const;

/** A job's age range in days (posted date, else added): either bound may be open. */
export type AgeRange = { min?: number; max?: number };

/** The Posted menu's quick choices; their bounds match the Age pill's colors. */
export const POSTED_PRESETS: { label: string; range: AgeRange }[] = [
  { label: "Today", range: { max: 1 } },
  { label: "Last 7 days", range: { max: 7 } },
  { label: "1–2 weeks ago", range: { min: 7, max: 14 } },
  { label: "2–4 weeks ago", range: { min: 14, max: 28 } },
  { label: "Over 4 weeks ago", range: { min: 28 } },
];

/** Most days a posted bound may name (10 years). */
const MAX_AGE_DAYS = 3_650;

/** The tag kinds the list filters on, and their URL keys. */
export const TAG_FILTER_KEYS: Record<TagKind, string> = {
  level: "level",
  category: "cat",
  tech: "tech",
  work_mode: "mode",
  country: "country",
  ai: "ai",
};

export type TagFilterParams = Partial<Record<TagKind, string[]>>;

export type JobListParams = {
  tab: JobTab;
  q: string;
  sort: JobSort;
  minScore?: number;
  posted?: AgeRange;
  /** Per tag kind, the values a job must have one of. `ai: ["yes"]` = AI-focused only. */
  tags: TagFilterParams;
  /** Only jobs marked as top choices. */
  top: boolean;
  /** 1-based. */
  page: number;
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const oneOf = <T extends number>(options: readonly T[], value: string | undefined) =>
  options.find((o) => String(o) === value);

/** `7-14`, `-7` (within 7 days), `28-` (over 28 days); a bare `7` (older links) is `-7`. */
export function parseAgeRange(value: string | undefined): AgeRange | undefined {
  if (!value) return undefined;
  const bare = /^\d+$/.test(value) ? `-${value}` : value;
  const match = bare.match(/^(\d*)-(\d*)$/);
  if (!match) return undefined;
  const bound = (s: string | undefined) => {
    if (!s) return undefined;
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) && n >= 0 && n <= MAX_AGE_DAYS ? n : undefined;
  };
  let min = bound(match[1]);
  let max = bound(match[2]);
  if (min !== undefined && max !== undefined && min > max) [min, max] = [max, min];
  if (min === 0) min = undefined;
  return min === undefined && max === undefined ? undefined : { min, max };
}

export const formatAgeRange = (range: AgeRange) => `${range.min ?? ""}-${range.max ?? ""}`;

/** "1–2 weeks ago", or "7–20 days ago" / "≤ 3 days" / "≥ 40 days" for a custom range. */
export function ageRangeLabel(range: AgeRange): string {
  const preset = POSTED_PRESETS.find((p) => p.range.min === range.min && p.range.max === range.max);
  if (preset) return preset.label;
  if (range.min !== undefined && range.max !== undefined) {
    return `${range.min}–${range.max} days ago`;
  }
  if (range.max !== undefined) return `Last ${range.max} day${range.max === 1 ? "" : "s"}`;
  return `Over ${range.min} days ago`;
}

function parseTags(params: Record<string, string | string[] | undefined>): TagFilterParams {
  const tags: TagFilterParams = {};
  for (const [kind, key] of Object.entries(TAG_FILTER_KEYS) as [TagKind, string][]) {
    const raw = first(params[key]);
    if (!raw) continue;
    const allowed = tagChoices(kind);
    const values = kind === "ai" ? (raw === "1" ? ["yes"] : []) : raw.split(",");
    const kept = [...new Set(values.map((v) => v.trim()))].filter((v) => allowed.includes(v));
    if (kept.length > 0) tags[kind] = kept;
  }
  return tags;
}

/** `?tab=&q=&sort=&min=&posted=&level=&cat=&tech=&mode=&country=&ai=&top=&page=`. */
export function parseJobListParams(
  params: Record<string, string | string[] | undefined>,
): JobListParams {
  const tab = JOB_TABS.find((t) => t === first(params.tab)) ?? DEFAULT_JOB_TAB;
  const sort = first(params.sort);
  const page = Number.parseInt(first(params.page) ?? "1", 10);
  return {
    tab,
    q: (first(params.q) ?? "").trim().slice(0, 200),
    sort: sort === "fit" || sort === "latest" ? sort : defaultSort(tab),
    minScore: oneOf(MIN_SCORE_OPTIONS, first(params.min)),
    posted: parseAgeRange(first(params.posted)),
    tags: parseTags(params),
    top: first(params.top) === "1",
    page: Number.isFinite(page) && page > 1 ? Math.min(page, 1_000) : 1,
  };
}

/** The query string of these params, leaving out defaults (no leading `?`). */
export function jobListQuery(params: JobListParams): URLSearchParams {
  const search = new URLSearchParams();
  if (params.tab !== DEFAULT_JOB_TAB) search.set("tab", params.tab);
  if (params.q) search.set("q", params.q);
  if (params.sort !== defaultSort(params.tab)) search.set("sort", params.sort);
  if (params.minScore) search.set("min", String(params.minScore));
  if (params.posted) search.set("posted", formatAgeRange(params.posted));
  for (const [kind, key] of Object.entries(TAG_FILTER_KEYS) as [TagKind, string][]) {
    const values = params.tags[kind];
    if (!values?.length) continue;
    search.set(key, kind === "ai" ? "1" : values.join(","));
  }
  if (params.top) search.set("top", "1");
  if (params.page > 1) search.set("page", String(params.page));
  return search;
}

/** The /jobs URL for these params, leaving out defaults. */
export function jobListHref(params: JobListParams): string {
  const query = jobListQuery(params).toString();
  return query ? `/jobs?${query}` : "/jobs";
}

/** Same list with another tab, sort or filter: back to page 1 (and the tab's default sort). */
export function withParams(params: JobListParams, change: Partial<JobListParams>): string {
  const tabChanged = change.tab !== undefined && change.tab !== params.tab;
  return jobListHref({
    ...params,
    ...(tabChanged ? { sort: defaultSort(change.tab as JobTab) } : {}),
    page: 1,
    ...change,
  });
}

/** One tag kind's values changed (empty = filter off). */
export const withTag = (params: JobListParams, kind: TagKind, values: string[]) =>
  withParams(params, { tags: { ...params.tags, [kind]: values.length ? values : undefined } });

/** How many filters are on (each tag kind counts once). */
export const filterCount = (p: JobListParams) =>
  [p.minScore, p.posted, p.top || undefined].filter(Boolean).length +
  Object.values(p.tags).filter((v) => v?.length).length;

/** Whether any filter is on. */
export const hasFilters = (p: JobListParams) => filterCount(p) > 0;

/** The same list with every filter off (tab, search and sort kept). */
export const withoutFilters = (p: JobListParams) =>
  withParams(p, {
    minScore: undefined,
    posted: undefined,
    tags: {},
    top: false,
  });
