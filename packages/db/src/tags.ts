import {
  cleanOverrides,
  jobTags as deriveJobTags,
  effectiveTags,
  type JobTag,
  type ListingFacts,
  TAGS_VERSION,
  type TagKind,
  type TagOverrides,
} from "@copilot/shared";
import { eq, inArray, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "./index";
import { jobs, jobTags } from "./schema";
import { serializeWrites } from "./write-lock";

// A job's filter tags (`app_job_tags`): derived by code from its title and verified listing
// facts (`jobTags` in @copilot/shared), the user's corrections (`tag_overrides`) on top.
// Rewritten whole whenever an input changes: facts saved, title renamed, overrides edited, or
// the rules changed (`TAGS_VERSION`, rebuilt at startup by `rebuildJobTags`).

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Pick<Db, "select">;

type TagSource = {
  id: string;
  title: string | null;
  facts: ListingFacts | null;
  tagOverrides: TagOverrides | null;
};

const tagSourceColumns = {
  id: jobs.id,
  title: jobs.title,
  facts: jobs.facts,
  tagOverrides: jobs.tagOverrides,
};

/** Jobs with a posting from a board that marked it remote. */
async function boardRemoteIds(db: Reader, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: sql<string>`p.job_id` })
    .from(sql`app_postings p`)
    .where(
      sql`p.remote = 1 and p.job_id in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
  return new Set(rows.map((r) => r.id));
}

/** The tags a job shows and filters on. */
export function tagsFor(job: TagSource, boardRemote: boolean): JobTag[] {
  return effectiveTags(
    deriveJobTags({ title: job.title, facts: job.facts, boardRemote }),
    job.tagOverrides,
  );
}

/** Replaces the tags of some jobs (inside the caller's transaction). */
async function writeTags(tx: Tx, rows: TagSource[], remote: Set<string>): Promise<void> {
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  await tx.delete(jobTags).where(inArray(jobTags.jobId, ids));
  const values = rows.flatMap((row) =>
    tagsFor(row, remote.has(row.id)).map((t) => ({ jobId: row.id, kind: t.kind, value: t.value })),
  );
  // SQLite allows 32k bound parameters; 3 per row.
  for (let i = 0; i < values.length; i += 5_000) {
    await tx
      .insert(jobTags)
      .values(values.slice(i, i + 5_000))
      .onConflictDoNothing();
  }
  await tx.update(jobs).set({ tagsVersion: TAGS_VERSION }).where(inArray(jobs.id, ids));
}

/** Derives one job's tags again (inside the caller's write: facts saved, title renamed). */
export async function refreshJobTags(tx: Tx, jobId: string): Promise<void> {
  const [row] = await tx.select(tagSourceColumns).from(jobs).where(eq(jobs.id, jobId));
  if (!row) return;
  await writeTags(tx, [row], await boardRemoteIds(tx, [jobId]));
}

/** Jobs per transaction in `rebuildJobTags` (keeps the write lock short for the other process). */
const REBUILD_BATCH = 500;

/**
 * Derives the tags of every job whose tags are missing or older than `TAGS_VERSION`: code
 * only, no model. Runs from `migrateDb`. Returns how many jobs it rewrote.
 */
export async function rebuildJobTags(db: Db): Promise<number> {
  const stale = or(isNull(jobs.tagsVersion), lt(jobs.tagsVersion, TAGS_VERSION));
  let done = 0;
  for (;;) {
    // Read inside the write transaction (libsql's default is BEGIN IMMEDIATE): facts the other
    // process saves meanwhile can't be overwritten by tags derived from the old ones.
    const n = await serializeWrites(db, () =>
      db.transaction(async (tx) => {
        const rows = await tx.select(tagSourceColumns).from(jobs).where(stale).limit(REBUILD_BATCH);
        if (rows.length === 0) return 0;
        const remote = await boardRemoteIds(
          tx,
          rows.map((r) => r.id),
        );
        await writeTags(tx, rows, remote);
        return rows.length;
      }),
    );
    done += n;
    if (n < REBUILD_BATCH) return done;
  }
}

/** A job's tags and the user's corrections (the job page's tag editor). */
export async function jobTagsOf(
  db: Db,
  jobId: string,
): Promise<{ tags: JobTag[]; overrides: TagOverrides | null }> {
  const [tags, [job]] = await Promise.all([
    db
      .select({ kind: jobTags.kind, value: jobTags.value })
      .from(jobTags)
      .where(eq(jobTags.jobId, jobId)),
    db.select({ overrides: jobs.tagOverrides }).from(jobs).where(eq(jobs.id, jobId)),
  ]);
  return { tags, overrides: job?.overrides ?? null };
}

/**
 * Sets the user's values for one kind (only known values are kept), or `null` to go back to
 * what the listing says. Leaves status and `updatedAt` alone. Returns the job's tags, or null
 * when the job doesn't exist.
 */
export function setJobTagOverride(
  db: Db,
  jobId: string,
  kind: TagKind,
  values: string[] | null,
): Promise<{ tags: JobTag[]; overrides: TagOverrides | null } | null> {
  return serializeWrites(db, () =>
    db.transaction(async (tx) => {
      const [job] = await tx
        .select({ overrides: jobs.tagOverrides })
        .from(jobs)
        .where(eq(jobs.id, jobId));
      if (!job) return null;
      const next: TagOverrides = { ...(job.overrides ?? {}) };
      if (values === null) delete next[kind];
      else Object.assign(next, cleanOverrides({ [kind]: values }));
      const overrides = Object.keys(next).length > 0 ? next : null;
      await tx.update(jobs).set({ tagOverrides: overrides }).where(eq(jobs.id, jobId));
      await refreshJobTags(tx, jobId);
      const tags = await tx
        .select({ kind: jobTags.kind, value: jobTags.value })
        .from(jobTags)
        .where(eq(jobTags.jobId, jobId));
      return { tags, overrides };
    }),
  );
}

/** One facet: how many jobs carry each value of a kind. */
export type TagFacets = Partial<Record<TagKind, { value: string; count: number }[]>>;

/** Tag filters: per kind, the values a job must have one of (kinds combine with AND). */
export type TagFilters = Partial<Record<TagKind, string[]>>;

/** SQL conditions for tag filters on `app_jobs` rows. */
export function tagConditions(filters: TagFilters) {
  return Object.entries(filters)
    .filter(([, values]) => values && values.length > 0)
    .map(
      ([kind, values]) =>
        sql`exists (select 1 from app_job_tags t where t.job_id = "app_jobs"."id" and t.kind = ${kind} and t.value in (${sql.join(
          (values ?? []).map((v) => sql`${v}`),
          sql`, `,
        )}))`,
    );
}

/** Counts per kind and value over the jobs matching `where` (the filter menus). */
export async function tagFacets(db: Db, where: SQL | undefined): Promise<TagFacets> {
  const rows = await db
    .select({ kind: jobTags.kind, value: jobTags.value, count: sql<number>`count(*)` })
    .from(jobTags)
    .innerJoin(jobs, eq(jobs.id, jobTags.jobId))
    .where(where)
    .groupBy(jobTags.kind, jobTags.value)
    .orderBy(sql`count(*) desc`, jobTags.value);
  const facets: TagFacets = {};
  for (const row of rows) {
    const list = facets[row.kind] ?? [];
    list.push({ value: row.value, count: row.count });
    facets[row.kind] = list;
  }
  return facets;
}
