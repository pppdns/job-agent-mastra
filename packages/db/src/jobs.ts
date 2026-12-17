import { createHash, randomUUID } from "node:crypto";
import {
  CLOSED_JOB_STATUSES,
  companyKey,
  type JobLabel,
  type JobStatus,
  listingPostedDate,
  MAX_INTERVIEW_ROUNDS,
  MAX_JOB_NOTES_CHARS,
  MAX_JOB_TITLE_CHARS,
  normalizeJobLabels,
  normalizeText,
  readListing,
} from "@copilot/shared";
import { and, desc, eq, inArray, isNull, like, or, sql } from "drizzle-orm";
import { atsKey } from "./ats";
import type { Db } from "./index";
import {
  type Job,
  type JobOrigin,
  jobs,
  type Source,
  type SourceKind,
  type SourceProvider,
  sources,
} from "./schema";
import { refreshJobTags } from "./tags";
import { canonicalWebUrl } from "./url";
import { serializeWrites } from "./write-lock";

export const MAX_SNAPSHOT_CHARS = 100_000;

/** "company key|normalized title", for listings without a stable id (also across boards). */
export const dedupeKey = (company: string, title: string) =>
  `${companyKey(company)}|${normalizeText(title)}`;

export type ListingIdentity = {
  linkedinJobId?: string | null;
  canonicalUrl?: string | null;
  /** Defaults to `atsKey(canonicalUrl)`. */
  atsKey?: string | null;
  company?: string | null;
  title?: string | null;
  location?: string | null;
  /** Only used when the job is created. */
  origin?: JobOrigin;
};

export type UpsertOptions = {
  /** false: matching an existing job doesn't bump its `updatedAt` (discovery re-sightings). */
  touch?: boolean;
};

/**
 * Finds the job for a listing or creates it. Match order: LinkedIn job id, ATS key (the same
 * ATS job under any URL form), canonical URL, then company + title, but only against a job
 * whose stable ids don't contradict ours.
 * Existing title/company are never overwritten; missing ids and location are filled in.
 */
export function upsertJob(
  db: Db,
  identity: ListingIdentity,
  options: UpsertOptions = {},
): Promise<{ job: Job; created: boolean }> {
  return serializeWrites(db, () => upsertJobUnlocked(db, identity, options));
}

/** Same as `upsertJob`, for callers already inside `serializeWrites` (not a transaction). */
export async function upsertJobUnlocked(
  db: Db,
  identity: ListingIdentity,
  options: UpsertOptions = {},
): Promise<{ job: Job; created: boolean }> {
  const key =
    identity.company && identity.title ? dedupeKey(identity.company, identity.title) : null;
  const ats = identity.atsKey ?? atsKey(identity.canonicalUrl);

  return db.transaction(async (tx) => {
    const byId = identity.linkedinJobId
      ? await tx.query.jobs.findFirst({ where: eq(jobs.linkedinJobId, identity.linkedinJobId) })
      : undefined;
    const byAts = ats ? await tx.query.jobs.findFirst({ where: eq(jobs.atsKey, ats) }) : undefined;
    const byUrl =
      !byId && !byAts && identity.canonicalUrl
        ? await tx.query.jobs.findFirst({ where: eq(jobs.canonicalUrl, identity.canonicalUrl) })
        : undefined;
    const byKey =
      !byId && !byAts && !byUrl && key
        ? (await tx.query.jobs.findMany({ where: eq(jobs.dedupeKey, key) })).find(
            (job) =>
              compatible(job.linkedinJobId, identity.linkedinJobId) &&
              compatible(job.atsKey, ats) &&
              compatible(job.canonicalUrl, identity.canonicalUrl),
          )
        : undefined;
    const existing = byId ?? byAts ?? byUrl ?? byKey;
    const now = new Date();

    if (existing) {
      const [job] = await tx
        .update(jobs)
        .set({
          linkedinJobId: existing.linkedinJobId ?? identity.linkedinJobId ?? null,
          canonicalUrl: existing.canonicalUrl ?? identity.canonicalUrl ?? null,
          // Never take a key another job holds (matched by LinkedIn id, but on another ATS job).
          atsKey: existing.atsKey ?? (byAts && byAts.id !== existing.id ? null : ats),
          company: existing.company ?? identity.company ?? null,
          title: existing.title ?? identity.title ?? null,
          location: existing.location ?? identity.location ?? null,
          dedupeKey: existing.dedupeKey ?? key,
          companyKey:
            existing.companyKey ?? (identity.company ? companyKey(identity.company) : null),
          ...(options.touch === false ? {} : { updatedAt: now }),
        })
        .where(eq(jobs.id, existing.id))
        .returning();
      if (!job) throw new Error("job update returned no row");
      await reindexJob(tx, job.id);
      // A title filled in now gives the job its title tags.
      if (existing.title === null && job.title !== null) await refreshJobTags(tx, job.id);
      return { job, created: false };
    }

    const [job] = await tx
      .insert(jobs)
      .values({
        id: randomUUID(),
        linkedinJobId: identity.linkedinJobId ?? null,
        canonicalUrl: identity.canonicalUrl ?? null,
        atsKey: ats,
        company: identity.company ?? null,
        title: identity.title ?? null,
        location: identity.location ?? null,
        dedupeKey: key,
        companyKey: identity.company ? companyKey(identity.company) : null,
        origin: identity.origin ?? "chat",
        updatedAt: now,
      })
      .returning();
    if (!job) throw new Error("job insert returned no row");
    await reindexJob(tx, job.id);
    await refreshJobTags(tx, job.id);
    return { job, created: true };
  });
}

/**
 * The saved job behind a listing URL, without fetching it: by LinkedIn job id, the job's
 * canonical URL, or a listing snapshot (LinkedIn or employer posting) read from that URL.
 * URLs compare without tracking parameters or fragment, also for snapshots stored with them.
 * Research pages (`web` sources) never count, so a company page is never taken for a job.
 */
export async function findJobByUrl(
  db: Db,
  input: { linkedinJobId?: string | null; urls: string[] },
): Promise<Job | undefined> {
  if (input.linkedinJobId) {
    const job = await db.query.jobs.findFirst({
      where: eq(jobs.linkedinJobId, input.linkedinJobId),
    });
    if (job) return job;
  }
  const keys = [...new Set(input.urls.flatMap((u) => atsKey(u) ?? []))];
  if (keys.length > 0) {
    const byAts = await db.query.jobs.findFirst({ where: inArray(jobs.atsKey, keys) });
    if (byAts) return byAts;
  }
  const wanted = new Set(input.urls.flatMap((u) => canonicalOrNull(u) ?? []));
  if (wanted.size === 0) return undefined;
  const byUrl = await db.query.jobs.findFirst({
    where: inArray(jobs.canonicalUrl, [...wanted]),
  });
  if (byUrl) return byUrl;
  // Stored snapshot URLs may still carry tracking parameters: fetch same-path candidates,
  // then compare canonical forms.
  const paths = [...wanted].map((u) => u.split(/[?#]/)[0] ?? u);
  const candidates = await db.query.sources.findMany({
    where: and(
      inArray(sources.kind, ["linkedin", "ats", "board"]),
      or(
        ...paths.flatMap((p) => [
          eq(sources.url, p),
          like(sources.url, `${p}?%`),
          like(sources.url, `${p}#%`),
        ]),
      ),
    ),
    orderBy: desc(sources.retrievedAt),
  });
  const source = candidates.find((s) => s.url && wanted.has(canonicalOrNull(s.url) ?? ""));
  return source ? db.query.jobs.findFirst({ where: eq(jobs.id, source.jobId) }) : undefined;
}

const canonicalOrNull = (url: string) => {
  try {
    return canonicalWebUrl(new URL(url));
  } catch {
    return null;
  }
};

const compatible = (stored: string | null, incoming: string | null | undefined) =>
  !stored || !incoming || stored === incoming;

export type NewSource = {
  jobId: string;
  kind: SourceKind;
  provider: SourceProvider;
  url?: string | null;
  content: string;
  threadId?: string | null;
  retrievedAt?: Date;
  /** The attached file a `pdf` source was read from. */
  uploadId?: string | null;
};

/** Stores a bounded snapshot. Re-reading identical content for the same job returns the existing row. */
export function addSource(db: Db, input: NewSource): Promise<{ source: Source; created: boolean }> {
  return serializeWrites(db, () => addSourceUnlocked(db, input));
}

/** Same as `addSource`, for callers already inside `serializeWrites`. */
export async function addSourceUnlocked(
  db: Db,
  input: NewSource,
): Promise<{ source: Source; created: boolean }> {
  const truncated = input.content.length > MAX_SNAPSHOT_CHARS;
  const content = truncated ? input.content.slice(0, MAX_SNAPSHOT_CHARS) : input.content;
  const contentHash = createHash("sha256").update(content).digest("hex");
  const retrievedAt = input.retrievedAt ?? new Date();

  const [inserted] = await db
    .insert(sources)
    .values({
      id: randomUUID(),
      jobId: input.jobId,
      kind: input.kind,
      provider: input.provider,
      url: input.url ?? null,
      content,
      contentHash,
      truncated,
      threadId: input.threadId ?? null,
      retrievedAt,
      uploadId: input.uploadId ?? null,
      ...postedColumns(input.kind, content, retrievedAt),
    })
    .onConflictDoNothing({ target: [sources.jobId, sources.contentHash] })
    .returning();
  if (inserted) return { source: inserted, created: true };

  const existing = await db.query.sources.findFirst({
    where: (s, { and }) => and(eq(s.jobId, input.jobId), eq(s.contentHash, contentHash)),
  });
  if (!existing) throw new Error("source conflict without an existing row");
  return { source: existing, created: false };
}

function postedColumns(kind: string, content: string, retrievedAt: Date) {
  const posted = listingPostedDate(kind, content, retrievedAt);
  return { postedAt: posted?.postedAt ?? null, postedBasis: posted?.basis ?? ("none" as const) };
}

/**
 * Parses the posting date of sources saved before it was stored (`posted_basis` null). Runs from
 * `migrateDb`; once every row is parsed it matches nothing.
 */
export function backfillPostedDates(db: Db): Promise<number> {
  return serializeWrites(db, async () => {
    const rows = await db
      .select({
        id: sources.id,
        kind: sources.kind,
        content: sources.content,
        retrievedAt: sources.retrievedAt,
      })
      .from(sources)
      .where(isNull(sources.postedBasis));
    if (rows.length === 0) return 0;
    await db.transaction(async (tx) => {
      for (const row of rows) {
        await tx
          .update(sources)
          .set(postedColumns(row.kind, row.content, row.retrievedAt))
          .where(eq(sources.id, row.id));
      }
    });
    return rows.length;
  });
}

/**
 * Fills `company_key` (and recomputes `dedupe_key` with it) for jobs saved before company keys
 * existed. Runs from `migrateDb`; once every job with a company has a key it matches nothing.
 */
export function backfillCompanyKeys(db: Db): Promise<number> {
  return serializeWrites(db, async () => {
    const rows = await db
      .select({ id: jobs.id, company: jobs.company, title: jobs.title })
      .from(jobs)
      .where(and(isNull(jobs.companyKey), sql`${jobs.company} IS NOT NULL`));
    if (rows.length === 0) return 0;
    await db.transaction(async (tx) => {
      for (const row of rows) {
        if (!row.company) continue;
        await tx
          .update(jobs)
          .set({
            companyKey: companyKey(row.company),
            ...(row.title ? { dedupeKey: dedupeKey(row.company, row.title) } : {}),
          })
          .where(eq(jobs.id, row.id));
      }
    });
    return rows.length;
  });
}

/**
 * Fills `ats_key` from the canonical URL for jobs saved before ATS keys existed, skipping a key
 * another job already holds. Runs from `migrateDb`; afterwards only rows without an ATS URL
 * match, and those get nothing.
 */
export function backfillAtsKeys(db: Db): Promise<number> {
  return serializeWrites(db, async () => {
    const rows = await db
      .select({ id: jobs.id, canonicalUrl: jobs.canonicalUrl })
      .from(jobs)
      .where(and(isNull(jobs.atsKey), sql`${jobs.canonicalUrl} IS NOT NULL`));
    const taken = new Set(
      (
        await db.select({ atsKey: jobs.atsKey }).from(jobs).where(sql`${jobs.atsKey} IS NOT NULL`)
      ).map((r) => r.atsKey),
    );
    let filled = 0;
    await db.transaction(async (tx) => {
      for (const row of rows) {
        const key = atsKey(row.canonicalUrl);
        if (!key || taken.has(key)) continue;
        taken.add(key);
        await tx.update(jobs).set({ atsKey: key }).where(eq(jobs.id, row.id));
        filled += 1;
      }
    });
    return filled;
  });
}

/**
 * Whether a source is a read of the job's listing. Research also stores the pages it reads as
 * `web` sources, so a `web` source only counts when it is the job's own URL.
 */
export const isListingSource = (
  source: Pick<Source, "kind" | "url">,
  canonicalUrl: string | null,
) => source.kind !== "web" || (source.url !== null && source.url === canonicalUrl);

/**
 * A job's listing (see `isListingSource`): the newest read that holds the whole posting
 * (`readListing` in @copilot/shared), else the read with the most description words. So a later
 * partial copy (a board that sends only the company intro) never replaces a full one.
 */
export async function bestListingSource(db: Db, jobId: string): Promise<Source | undefined> {
  const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
  if (!job) return undefined;
  const rows = await db.query.sources.findMany({
    where: eq(sources.jobId, jobId),
    orderBy: desc(sources.retrievedAt),
  });
  let fallback: Source | undefined;
  let mostWords = -1;
  for (const source of rows) {
    if (!isListingSource(source, job.canonicalUrl)) continue;
    const read = readListing(source);
    if (read.complete) return source;
    if (read.quality.words > mostWords) {
      mostWords = read.quality.words;
      fallback = source;
    }
  }
  return fallback;
}

type Writer = Pick<Db, "run">;

/** Rebuilds a job's full-text row from its identity and latest draft overview. */
export async function reindexJob(db: Writer, jobId: string): Promise<void> {
  await db.run(sql`DELETE FROM app_jobs_fts WHERE job_id = ${jobId}`);
  await db.run(sql`
    INSERT INTO app_jobs_fts (job_id, title, company, location, summary)
    SELECT j.id, coalesce(j.title, ''), coalesce(j.company, ''), coalesce(j.location, ''),
      coalesce((SELECT json_extract(d.assessment, '$.overview') FROM app_job_drafts d
                WHERE d.job_id = j.id ORDER BY d.version DESC LIMIT 1), '')
    FROM app_jobs j WHERE j.id = ${jobId}`);
}

/** Turns free text into an FTS5 query of quoted prefix terms (no operators from the caller). */
export function ftsQuery(text: string, join: "AND" | "OR"): string | null {
  const terms = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
  return terms.length > 0 ? terms.map((t) => `"${t}"*`).join(` ${join} `) : null;
}

/**
 * Saved jobs matching free text (title, company, location, latest overview). All words must
 * match; if nothing does, any word may. Returns at most `limit` job ids, best first.
 */
export async function searchJobIds(db: Db, text: string, limit = 5): Promise<string[]> {
  for (const join of ["AND", "OR"] as const) {
    const query = ftsQuery(text, join);
    if (!query) return [];
    const rows = await db.all<{ job_id: string }>(
      sql`SELECT job_id FROM app_jobs_fts WHERE app_jobs_fts MATCH ${query} ORDER BY rank LIMIT ${limit}`,
    );
    if (rows.length > 0) return rows.map((r) => r.job_id);
  }
  return [];
}

/**
 * Sets the user's pipeline status. Closing statuses (`CLOSED_JOB_STATUSES`) archive the job;
 * moving back to an open status unarchives it. Setting the current status again is a no-op.
 * Drafts, snapshots and approvals are untouched. Returns undefined for an unknown job.
 */
export function setJobStatus(db: Db, jobId: string, status: JobStatus): Promise<Job | undefined> {
  return serializeWrites(db, async () => {
    const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
    if (!job || job.status === status) return job;
    const now = new Date();
    const [updated] = await db
      .update(jobs)
      .set({
        status,
        statusChangedAt: now,
        progressedAt: now,
        // A job entering a column goes below the cards the user arranged there.
        boardPosition: null,
        archivedAt: CLOSED_JOB_STATUSES.includes(status) ? (job.archivedAt ?? now) : null,
        // Interviews start at round 1; rounds are kept when leaving, so going back restores them.
        ...(status === "interviewing" && job.interviewRound === null && { interviewRound: 1 }),
      })
      .where(eq(jobs.id, jobId))
      .returning();
    return updated;
  });
}

/**
 * Sets the current / next interview round and the total (null = unknown). The round is clamped
 * to the total; a new round counts as progress (`progressedAt`), a new total alone doesn't.
 * Throws on out-of-range numbers; undefined for an unknown job.
 */
export async function setInterviewRounds(
  db: Db,
  jobId: string,
  input: { round: number; total: number | null },
): Promise<Job | undefined> {
  const { total } = input;
  const valid = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_INTERVIEW_ROUNDS;
  if (!valid(input.round) || (total !== null && !valid(total))) {
    throw new RangeError(
      `Interview rounds must be whole numbers from 1 to ${MAX_INTERVIEW_ROUNDS}`,
    );
  }
  const round = total === null ? input.round : Math.min(input.round, total);
  return serializeWrites(db, async () => {
    const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
    if (!job || (job.interviewRound === round && job.interviewRounds === total)) return job;
    const [updated] = await db
      .update(jobs)
      .set({
        interviewRound: round,
        interviewRounds: total,
        ...(job.interviewRound !== round && { progressedAt: new Date() }),
      })
      .where(eq(jobs.id, jobId))
      .returning();
    return updated;
  });
}

/**
 * Renames a job (trimmed, whitespace collapsed). The dedupe key keeps the listing's original
 * title, so the same listing shared again still matches; re-ingesting never overwrites a title.
 * Throws on an empty or too long title; undefined for an unknown job.
 */
export async function setJobTitle(db: Db, jobId: string, title: string): Promise<Job | undefined> {
  const text = title.replace(/\s+/g, " ").trim();
  if (!text) throw new RangeError("A job title can't be empty");
  if (text.length > MAX_JOB_TITLE_CHARS) {
    throw new RangeError(`Job titles are limited to ${MAX_JOB_TITLE_CHARS} characters`);
  }
  return serializeWrites(db, () =>
    db.transaction(async (tx) => {
      const job = await tx.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
      if (!job || job.title === text) return job;
      const [updated] = await tx
        .update(jobs)
        .set({ title: text })
        .where(eq(jobs.id, jobId))
        .returning();
      await reindexJob(tx, jobId);
      await refreshJobTags(tx, jobId);
      return updated;
    }),
  );
}

export type SetJobNotesResult =
  | { status: "saved"; notes: string | null; notesUpdatedAt: Date | null }
  | { status: "conflict" }
  | { status: "not_found" };

/**
 * Saves the user's note (trimmed; empty clears it). `expectedUpdatedAt` is the
 * `notesUpdatedAt` the editor loaded: when the note was saved elsewhere since, nothing is
 * written and the result is `conflict`.
 */
export async function setJobNotes(
  db: Db,
  jobId: string,
  notes: string,
  expectedUpdatedAt: Date | null,
): Promise<SetJobNotesResult> {
  const text = notes.trim() || null;
  if (text && text.length > MAX_JOB_NOTES_CHARS) {
    throw new RangeError(`Notes are limited to ${MAX_JOB_NOTES_CHARS} characters`);
  }
  return serializeWrites(db, async () => {
    const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
    if (!job) return { status: "not_found" };
    if ((job.notesUpdatedAt?.getTime() ?? null) !== (expectedUpdatedAt?.getTime() ?? null)) {
      return { status: "conflict" };
    }
    if (job.notes === text) {
      return { status: "saved", notes: job.notes, notesUpdatedAt: job.notesUpdatedAt };
    }
    const now = new Date();
    await db.update(jobs).set({ notes: text, notesUpdatedAt: now }).where(eq(jobs.id, jobId));
    return { status: "saved", notes: text, notesUpdatedAt: now };
  });
}

/**
 * Marks or unmarks a job as one of the user's top choices. A label beside the status: status,
 * progress and list order (`updatedAt`) stay as they are. Marking also keeps the job
 * (`kept_at`, like "Keep anyway"), so a job the screen or triage hid shows in the list.
 * Undefined for an unknown job.
 */
export function setJobTop(db: Db, jobId: string, top: boolean): Promise<Job | undefined> {
  return serializeWrites(db, async () => {
    const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
    if (!job || (job.topAt !== null) === top) return job;
    const [updated] = await db
      .update(jobs)
      .set(top ? { topAt: new Date(), keptAt: job.keptAt ?? new Date() } : { topAt: null })
      .where(eq(jobs.id, jobId))
      .returning();
    return updated;
  });
}

/**
 * Replaces the user's own labels on a job (UI only: never searched or sent to a model),
 * normalized with `normalizeJobLabels`. Status, progress and list order (`updatedAt`) stay as
 * they are; adding a label keeps the job (`kept_at`, like the top mark), so a hidden job shows.
 * Undefined for an unknown job.
 */
export function setJobLabels(
  db: Db,
  jobId: string,
  labels: readonly JobLabel[],
): Promise<Job | undefined> {
  return serializeWrites(db, async () => {
    const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
    if (!job) return undefined;
    const next = normalizeJobLabels(labels);
    if (JSON.stringify(next) === JSON.stringify(job.labels ?? [])) return job;
    const [updated] = await db
      .update(jobs)
      .set({
        labels: next.length > 0 ? next : null,
        ...(next.length > 0 && !job.keptAt ? { keptAt: new Date() } : {}),
      })
      .where(eq(jobs.id, jobId))
      .returning();
    return updated;
  });
}

/**
 * Archives or unarchives a job without changing its status; clears its Board position. Undefined
 * for an unknown job.
 */
export function setJobArchived(db: Db, jobId: string, archived: boolean): Promise<Job | undefined> {
  return serializeWrites(db, async () => {
    const job = await db.query.jobs.findFirst({ where: eq(jobs.id, jobId) });
    if (!job || (job.archivedAt !== null) === archived) return job;
    const [updated] = await db
      .update(jobs)
      // Restored, it goes below the cards the user arranged meanwhile, like a status change.
      .set({ archivedAt: archived ? new Date() : null, boardPosition: null })
      .where(eq(jobs.id, jobId))
      .returning();
    return updated;
  });
}
