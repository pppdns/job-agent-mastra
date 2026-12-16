import type {
  Assessment,
  EvidenceClass,
  JobLabel,
  ListingFacts,
  Preferences,
  ProfileFactKind,
  ResearchTopic,
  StoredLocationBlock,
  TagOverrides,
} from "@copilot/shared";
import {
  DISCOVERY_SOURCES,
  ELIGIBILITY,
  JOB_STATUSES,
  POSTED_BASES,
  PROFILE_FACT_KINDS,
  SALARY_PERIODS,
  TAG_KINDS,
} from "@copilot/shared";
import { sql } from "drizzle-orm";
import {
  blob,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// App-owned tables use the `app_` prefix; Mastra manages its own tables in the same file.

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`);

export const users = sqliteTable("app_users", {
  id: text("id").primaryKey(),
  createdAt: createdAt(),
});

export const JOB_ORIGINS = ["chat", "discovery"] as const;

/** Why the listing check dismissed a job: the closed link, its site and the signal seen. */
export type ListingClosed = {
  url: string;
  site: string;
  signal: string;
  /** The status the job had before (`new`, `shortlisted` or `to_apply`). */
  previousStatus: string;
};

/** A job listing, deduplicated by LinkedIn id, canonical URL, or normalized company + title. */
export const jobs = sqliteTable(
  "app_jobs",
  {
    id: text("id").primaryKey(),
    linkedinJobId: text("linkedin_job_id").unique(),
    canonicalUrl: text("canonical_url").unique(),
    /** `atsKey(url)` of an ATS job URL (`greenhouse:acme:123`): the strongest dedupe key. */
    atsKey: text("ats_key").unique(),
    company: text("company"),
    title: text("title"),
    location: text("location"),
    dedupeKey: text("dedupe_key"),
    /** The user's own pipeline status; changed only by the user (UI or an explicit chat ask). */
    status: text("status", { enum: JOB_STATUSES }).notNull().default("new"),
    statusChangedAt: integer("status_changed_at", { mode: "timestamp_ms" }),
    /** Set when archived (closing statuses archive automatically); hidden from the active list. */
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    /** Current / next interview round (1-based) and the total when known; set by the user. */
    interviewRound: integer("interview_round"),
    interviewRounds: integer("interview_rounds"),
    /** Last progress in the pipeline: a status change or a new interview round. */
    progressedAt: integer("progressed_at", { mode: "timestamp_ms" }),
    /** The user's free-text note; `notes_updated_at` is also the editor's conflict token. */
    notes: text("notes"),
    notesUpdatedAt: integer("notes_updated_at", { mode: "timestamp_ms" }),
    /** How the job got here: shared in a chat, or found by a discovery run. */
    origin: text("origin", { enum: JOB_ORIGINS }).notNull().default("chat"),
    /** `companyKey(company)`: matches the same company across boards. */
    companyKey: text("company_key"),
    /** Discovery triage (0–100) and its one-line reason; null = not triaged yet. */
    triageScore: integer("triage_score"),
    triageReason: text("triage_reason"),
    triageProfileVersion: integer("triage_profile_version"),
    triagedAt: integer("triaged_at", { mode: "timestamp_ms" }),
    /**
     * The listing explicitly excludes where the person lives (quote verified against it), from
     * triage or the latest assessment; hides a discovered job the user hasn't acted on or kept.
     */
    locationBlock: text("location_block", { mode: "json" }).$type<StoredLocationBlock>(),
    /** Verified listing facts (`ListingFacts`) and the extractor version; null = not extracted. */
    facts: text("facts", { mode: "json" }).$type<ListingFacts>(),
    factsVersion: integer("facts_version"),
    extractedAt: integer("extracted_at", { mode: "timestamp_ms" }),
    /**
     * Whether the person may work on the job from home, decided by code from `facts` and the
     * home preference (`decideEligibility`); null = no facts or no home yet. closed and
     * likely_closed hide a discovered job the user hasn't acted on or kept.
     */
    eligibility: text("eligibility", { enum: ELIGIBILITY }),
    eligibilityQuote: text("eligibility_quote"),
    /** The user's corrections of the job's tags, per kind (`effectiveTags`); null = none. */
    tagOverrides: text("tag_overrides", { mode: "json" }).$type<TagOverrides>(),
    /** `TAGS_VERSION` the job's `app_job_tags` rows were derived with; null = never. */
    tagsVersion: integer("tags_version"),
    /** The user kept a job the screen or triage would hide. */
    keptAt: integer("kept_at", { mode: "timestamp_ms" }),
    /** When the daily listing check last looked at this job's links (null = never). */
    listingCheckedAt: integer("listing_checked_at", { mode: "timestamp_ms" }),
    /**
     * When the listing check found one of the job's links closed and dismissed the job, with
     * the evidence. Kept if the user restores the job, so it is never dismissed again.
     */
    listingClosedAt: integer("listing_closed_at", { mode: "timestamp_ms" }),
    listingClosed: text("listing_closed", { mode: "json" }).$type<ListingClosed>(),
    /** When the user marked the job as a top choice (a label, not a status; null = not top). */
    topAt: integer("top_at", { mode: "timestamp_ms" }),
    /** The user's own labels, UI only (`normalizeJobLabels`; null = none). */
    labels: text("labels", { mode: "json" }).$type<JobLabel[]>(),
    /** The user's order within its Board column (0 = top); null = not arranged, sorts after. */
    boardPosition: integer("board_position"),
    /** When the user first opened a discovered job (null = unseen). */
    seenAt: integer("seen_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("app_jobs_dedupe_key_idx").on(t.dedupeKey),
    index("app_jobs_archived_status_idx").on(t.archivedAt, t.status),
    index("app_jobs_company_key_idx").on(t.companyKey),
    index("app_jobs_eligibility_idx").on(t.eligibility),
  ],
);

/**
 * A job's filter tags (`jobTags` from title and listing facts, the user's overrides applied):
 * what /jobs filters and counts on. Rewritten whole per job (`writeJobTags`).
 */
export const jobTags = sqliteTable(
  "app_job_tags",
  {
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: TAG_KINDS }).notNull(),
    value: text("value").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.jobId, t.kind, t.value] }),
    index("app_job_tags_kind_value_idx").on(t.kind, t.value),
  ],
);

/**
 * `board`: a discovery source's posting (its description plus a stated header). `pdf`: the text of
 * a PDF the user attached in the chat (`upload_id` points at the file).
 */
export const SOURCE_KINDS = ["linkedin", "ats", "web", "pasted", "board", "pdf"] as const;
export const SOURCE_PROVIDERS = ["tavily", "firecrawl", "user", ...DISCOVERY_SOURCES] as const;
const POSTED_BASIS_VALUES = [...POSTED_BASES, "none"] as const;

/** A file the user attached in the chat (a PDF), with the text extracted from it. */
export const uploads = sqliteTable("app_uploads", {
  id: text("id").primaryKey(),
  fileName: text("file_name").notNull(),
  mediaType: text("media_type").notNull(),
  /** Size of `data` in bytes. */
  size: integer("size").notNull(),
  pages: integer("pages").notNull(),
  /** Extracted text, bounded (`MAX_UPLOAD_TEXT_CHARS`); `truncated` when it was longer. */
  text: text("text").notNull(),
  truncated: integer("truncated", { mode: "boolean" }).notNull(),
  data: blob("data", { mode: "buffer" }).notNull(),
  threadId: text("thread_id"),
  createdAt: createdAt(),
});

/** A bounded snapshot of what was actually read for a job, with provenance. */
export const sources = sqliteTable(
  "app_sources",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: SOURCE_KINDS }).notNull(),
    provider: text("provider", { enum: SOURCE_PROVIDERS }).notNull(),
    url: text("url"),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    truncated: integer("truncated", { mode: "boolean" }).notNull(),
    threadId: text("thread_id"),
    retrievedAt: integer("retrieved_at", { mode: "timestamp_ms" }).notNull(),
    /** When the company posted the job, as this snapshot states it (`listingPostedDate`). */
    postedAt: integer("posted_at", { mode: "timestamp_ms" }),
    /** How `postedAt` was read; `none` = parsed, no date; null = not parsed yet (backfill). */
    postedBasis: text("posted_basis", { enum: POSTED_BASIS_VALUES }),
    /** The attached file a `pdf` source was read from. */
    uploadId: text("upload_id").references(() => uploads.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("app_sources_job_content_uq").on(t.jobId, t.contentHash)],
);

/** Automatic, versioned assessment drafts. Every save is a new row; nothing is overwritten. */
export const jobDrafts = sqliteTable(
  "app_job_drafts",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    assessment: text("assessment", { mode: "json" }).$type<Assessment>().notNull(),
    /** Approved profile version the assessment was written against (0 = empty profile). */
    profileVersion: integer("profile_version").notNull().default(0),
    threadId: text("thread_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("app_job_drafts_job_version_uq").on(t.jobId, t.version)],
);

/** A profile change as shown for approval: every change with the fact's text before and after. */
export type ProfileChangePayload = {
  baseVersion: number;
  reason: string;
  changes: (
    | { op: "add"; kind: ProfileFactKind; text: string }
    | {
        op: "modify";
        factId: string;
        before: { kind: ProfileFactKind; text: string };
        kind: ProfileFactKind;
        text: string;
      }
    | { op: "remove"; factId: string; before: { kind: ProfileFactKind; text: string } }
  )[];
  /** A change of the structured preferences (edited on the profile page). */
  preferences?: { before: Preferences; after: Preferences };
};

export const APPROVAL_KINDS = ["profile_change"] as const;
export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "superseded",
  "stale",
] as const;

/**
 * Profile changes: proposed by the copilot (pending until the user decides, bound to the chat
 * and the exact payload hash) or made by the user on the profile page (approved on insert).
 */
export const approvals = sqliteTable("app_approvals", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: APPROVAL_KINDS }).notNull(),
  status: text("status", { enum: APPROVAL_STATUSES }).notNull(),
  threadId: text("thread_id").notNull(),
  payload: text("payload", { mode: "json" }).$type<ProfileChangePayload>().notNull(),
  payloadHash: text("payload_hash").notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  /** Profile version created by an approved profile_change. */
  profileVersion: integer("profile_version"),
  createdAt: createdAt(),
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
});

/** One row per approved profile change; the highest version is the current profile. */
export const profileVersions = sqliteTable("app_profile_versions", {
  version: integer("version").primaryKey(),
  approvalId: text("approval_id").notNull().unique(),
  /** Structured preferences as of this version (carried forward by fact-only changes). */
  preferences: text("preferences", { mode: "json" }).$type<Preferences>(),
  createdAt: createdAt(),
});

/** Profile facts. A fact is current while `supersededInVersion` is null; history is kept. */
export const profileFacts = sqliteTable(
  "app_profile_facts",
  {
    id: text("id").primaryKey(),
    /** Short, permanent number shown to models as `f<handle>` (never reused); see factHandle. */
    handle: integer("handle").notNull().default(0),
    kind: text("kind", { enum: PROFILE_FACT_KINDS }).notNull(),
    text: text("text").notNull(),
    createdInVersion: integer("created_in_version").notNull(),
    supersededInVersion: integer("superseded_in_version"),
    /** The fact this one replaced (modify). */
    supersedesId: text("supersedes_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("app_profile_facts_current_idx").on(t.supersededInVersion),
    uniqueIndex("app_profile_facts_handle_idx").on(t.handle),
  ],
);

/** Researched claims, written one by one during a research run (partial results survive stops). */
export const claims = sqliteTable(
  "app_claims",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    runId: text("run_id").notNull(),
    threadId: text("thread_id"),
    topic: text("topic").$type<ResearchTopic>().notNull(),
    text: text("text").notNull(),
    evidence: text("evidence").$type<EvidenceClass>().notNull(),
    sourceIds: text("source_ids", { mode: "json" }).$type<string[]>().notNull(),
    quote: text("quote"),
    publishedAt: text("published_at"),
    eventDate: text("event_date"),
    createdAt: createdAt(),
  },
  (t) => [index("app_claims_job_idx").on(t.jobId)],
);

/**
 * One posting per board and board id, as discovery found it. Postings that fail the screen stay
 * here with their reasons and never become jobs; passing ones point at their (deduped) job, so
 * one job can have postings on several boards.
 */
export const postings = sqliteTable(
  "app_postings",
  {
    id: text("id").primaryKey(),
    source: text("source", { enum: DISCOVERY_SOURCES }).notNull(),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    applyUrl: text("apply_url"),
    title: text("title").notNull(),
    company: text("company").notNull(),
    companyKey: text("company_key").notNull(),
    location: text("location"),
    remote: integer("remote", { mode: "boolean" }),
    regions: text("regions", { mode: "json" }).$type<string[]>().notNull(),
    salaryMin: real("salary_min"),
    salaryMax: real("salary_max"),
    salaryCurrency: text("salary_currency"),
    salaryPeriod: text("salary_period", { enum: SALARY_PERIODS }),
    salaryText: text("salary_text"),
    seniority: text("seniority"),
    employmentType: text("employment_type"),
    postedAt: integer("posted_at", { mode: "timestamp_ms" }),
    description: text("description").notNull(),
    /** Why the screen rejected it; null = passed. */
    screenReasons: text("screen_reasons", { mode: "json" }).$type<string[]>(),
    jobId: text("job_id").references(() => jobs.id, { onDelete: "set null" }),
    firstRunId: text("first_run_id"),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("app_postings_source_external_uq").on(t.source, t.externalId),
    index("app_postings_job_idx").on(t.jobId),
    index("app_postings_first_seen_idx").on(t.firstSeenAt),
  ],
);

/** The structured search settings (`SearchSettings`), a single row with id 1. */
export const searchSettings = sqliteTable("app_search_settings", {
  id: integer("id").primaryKey(),
  settings: text("settings", { mode: "json" }).$type<unknown>().notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const DISCOVERY_RUN_STATUSES = ["running", "completed", "failed", "interrupted"] as const;
/**
 * `triage`, `assess` and `extract` are manual runs that skip fetching (from /discovery);
 * `extract` only extracts listing facts (the backfill).
 */
export const DISCOVERY_TRIGGERS = ["schedule", "manual", "triage", "assess", "extract"] as const;
export const SOURCE_RUN_STATUSES = ["ok", "partial", "failed", "skipped"] as const;

/** What one source did in one run (stored as JSON on the run). */
export type SourceRunResult = {
  source: (typeof DISCOVERY_SOURCES)[number];
  status: (typeof SOURCE_RUN_STATUSES)[number];
  /** Short, secret-free explanation for failed/partial/skipped. */
  message?: string;
  /** Searches of a partial run that failed (not set when only a cap stopped it). */
  failures?: string[];
  fetched: number;
  /** Items the source returned that failed validation. */
  invalid: number;
  /** Already-known postings seen again. */
  seen: number;
  /** New postings that failed the screen. */
  filtered: number;
  /** New postings that became a new job. */
  newJobs: number;
  /** New postings merged into an existing job (same job on another board, or a repost). */
  merged: number;
  /** Provider cost of this source in this run (USD; Apify reports it, free feeds are 0). */
  costUsd: number;
  durationMs: number;
  /** Lower bound of the posting dates asked for (ISO), so the next run continues from here. */
  since?: string;
  /** Apify runs of this source in this run (one per search), to look up their datasets. */
  providerRuns?: { label: string; runId: string; datasetId: string }[];
  /** Searches of a partial run that ran (labels): the next run continues each from this run. */
  doneSearches?: string[];
};

export const RAW_ITEM_KINDS = ["invalid", "sample"] as const;

/**
 * Raw provider items as a source received them, for checking and replaying parsers later: every
 * item that failed parsing (capped per run) and a few valid ones per source and run. Third-party
 * data, never shown as instructions; pruned after `RAW_ITEM_RETENTION_DAYS`.
 */
export const rawItems = sqliteTable(
  "app_raw_items",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => discoveryRuns.id, { onDelete: "cascade" }),
    source: text("source", { enum: DISCOVERY_SOURCES }).notNull(),
    kind: text("kind", { enum: RAW_ITEM_KINDS }).notNull(),
    /** The item as JSON (an oversized one is replaced by its keys and size). */
    payload: text("payload").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("app_raw_items_run_idx").on(t.runId),
    index("app_raw_items_source_kind_idx").on(t.source, t.kind, t.createdAt),
  ],
);

export type RawItem = typeof rawItems.$inferSelect;

/** What a run did after fetching: triage, full assessments of the best matches, the digest. */
export type FunnelResult = {
  /** Jobs whose listing facts this run extracted, failed, and still waiting (older runs: absent). */
  extracted?: number;
  extractFailed?: number;
  extractPending?: number;
  extractErrors?: string[];
  /** Jobs triaged in this run (new ones and ones left over from earlier runs). */
  triaged: number;
  triageFailed: number;
  /** Jobs still waiting for triage when the run stopped (budget or per-run cap). */
  triagePending: number;
  /** Triaged at or above the threshold. */
  matched: number;
  assessed: number;
  assessFailed: number;
  /** Model cost of triage + assessments (USD, estimated from tokens). */
  llmUsd: number;
  /** The first few distinct reasons triage calls failed. */
  triageErrors?: string[];
  /** The first few distinct reasons assessments failed (e.g. a draft the rules rejected). */
  assessErrors?: string[];
  /** Why triage or assessment stopped early (per-run cap, spend cap). */
  stoppedBy?: string;
  digest?: {
    status: "sent" | "skipped" | "failed";
    message: string;
    matches: number;
    /** Problems this run reported (failed sources, budget stops, failed steps). */
    problems?: string[];
    /** Stable keys of those problems (e.g. `linkedin:failed`), for the once-a-day throttle. */
    problemKeys?: string[];
    /** A problems-only alert (no matches) rather than a digest. */
    alert?: boolean;
  };
};

export const DISCOVERY_STEPS = ["fetch", "extract", "triage", "assess", "report"] as const;
export type DiscoveryStep = (typeof DISCOVERY_STEPS)[number];

/** Where a running discovery run is right now (cleared when it ends). Dates are ISO strings. */
export type RunProgress = {
  step: DiscoveryStep;
  stepStartedAt: string;
  /** The source being fetched (fetch step only). */
  source?: (typeof DISCOVERY_SOURCES)[number];
  sourceStartedAt?: string;
  /** Work done in the step or source so far: searches or requests of the source, jobs triaged or assessed. */
  done?: number;
  total?: number;
  /** What is being worked on, e.g. the current search phrase. */
  label?: string;
  updatedAt: string;
};

/** One discovery run (scheduled or manual) with per-source results. */
export const discoveryRuns = sqliteTable(
  "app_discovery_runs",
  {
    id: text("id").primaryKey(),
    trigger: text("trigger", { enum: DISCOVERY_TRIGGERS }).notNull(),
    status: text("status", { enum: DISCOVERY_RUN_STATUSES }).notNull(),
    /** Look-back of a manual backfill (days); null = since the last good run. */
    lookbackDays: integer("lookback_days"),
    error: text("error"),
    sources: text("sources", { mode: "json" }).$type<SourceRunResult[]>().notNull(),
    funnel: text("funnel", { mode: "json" }).$type<FunnelResult>(),
    /** Live position of a running run; null once it ends. */
    progress: text("progress", { mode: "json" }).$type<RunProgress>(),
    /** Provider + model cost of the run (USD, estimated). */
    estimatedUsd: real("estimated_usd").notNull().default(0),
    /** Mastra workflow run id, for the Studio link. */
    workflowRunId: text("workflow_run_id"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("app_discovery_runs_started_idx").on(t.startedAt)],
);

export const RUN_STATUSES = ["running", "completed", "cancelled", "failed", "interrupted"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Chat runs (one per user turn). Maps a thread to its active durable run for reconnect/stop. */
export const runs = sqliteTable(
  "app_runs",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull(),
    status: text("status", { enum: RUN_STATUSES }).notNull(),
    error: text("error"),
    model: text("model"),
    traceId: text("trace_id"),
    /** Time to the first streamed text, ms. */
    ttftMs: integer("ttft_ms"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("app_runs_thread_idx").on(t.threadId, t.status)],
);

export const RUN_EVENT_TYPES = ["llm", "tool", "provider", "retry", "compaction", "error"] as const;
/** llm: model calls; search/extraction/browser: web providers; memory: compaction model. */
export const RUN_EVENT_CATEGORIES = [
  "llm",
  "search",
  "extraction",
  "browser",
  "memory",
  "app",
] as const;

/**
 * Everything a run did, one row per model call or provider call (so totals are sums and
 * nothing is counted twice), plus tool calls, retries, compaction and errors.
 */
export const runEvents = sqliteTable(
  "app_run_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    type: text("type", { enum: RUN_EVENT_TYPES }).notNull(),
    category: text("category", { enum: RUN_EVENT_CATEGORIES }).notNull(),
    /** Tool name, model id or provider operation. */
    name: text("name").notNull(),
    /** Who made the call: copilot, researcher, rescorer, observer, ingest. */
    actor: text("actor"),
    status: text("status", { enum: ["ok", "error"] }).notNull(),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
    durationMs: integer("duration_ms"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    /** Estimated cost from the static price table (USD). */
    estimatedUsd: real("estimated_usd"),
    /** Sanitized, size-limited details (args, query, URL, result summary). */
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>(),
  },
  (t) => [index("app_run_events_run_idx").on(t.runId)],
);

export type Job = typeof jobs.$inferSelect;
export type JobDraft = typeof jobDrafts.$inferSelect;
export type Approval = typeof approvals.$inferSelect;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export type ProfileFact = typeof profileFacts.$inferSelect;
export type Claim = typeof claims.$inferSelect;
export type Run = typeof runs.$inferSelect;
export type RunEvent = typeof runEvents.$inferSelect;
export type NewRunEvent = typeof runEvents.$inferInsert;
export type Source = typeof sources.$inferSelect;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type Upload = typeof uploads.$inferSelect;
export type SourceProvider = (typeof SOURCE_PROVIDERS)[number];
export type Posting = typeof postings.$inferSelect;
export type JobOrigin = (typeof JOB_ORIGINS)[number];
export type DiscoveryRun = typeof discoveryRuns.$inferSelect;
export type DiscoveryRunStatus = (typeof DISCOVERY_RUN_STATUSES)[number];
export type DiscoveryTrigger = (typeof DISCOVERY_TRIGGERS)[number];
