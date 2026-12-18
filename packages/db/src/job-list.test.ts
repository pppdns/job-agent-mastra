import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_SEARCH_SETTINGS,
  type Eligibility,
  type EligibilityDecision,
  FACTS_VERSION,
  type ListingFacts,
  type PostingInput,
  screenPosting,
} from "@copilot/shared";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { listJobs, saveDraft } from "./assessments";
import {
  countAwaitingTriage,
  digestMatches,
  jobsAwaitingTriage,
  jobsToAssess,
  keepPosting,
  newMatchCount,
  recordPosting,
  saveTriage,
  startDiscoveryRun,
} from "./discovery";
import {
  countAwaitingExtraction,
  jobsAwaitingExtraction,
  rederiveEligibility,
  saveFacts,
} from "./facts";
import { createDb, type Db, migrateDb } from "./index";
import {
  assessedJobCounts,
  belowThresholdJobs,
  companyJobCounts,
  companyJobs,
  jobListFacets,
  jobTabCounts,
  keepJob,
  listJobsPage,
  resetStaleTriage,
  screenedOutPostings,
  setJobsStatus,
  staleTriageCount,
} from "./job-list";
import { addSource, setJobStatus, setJobTop, upsertJob } from "./jobs";
import { decideApproval, proposeProfileChange } from "./profile";
import { jobs, postings } from "./schema";
import { jobTagsOf, rebuildJobTags, setJobTagOverride } from "./tags";

let db: Db;
let runId: string;

beforeEach(async () => {
  db = createDb(`file:${join(mkdtempSync(join(tmpdir(), "joblist-")), "test.db")}`);
  await migrateDb(db);
  runId = (await startDiscoveryRun(db, { trigger: "manual" }))?.id ?? "";
});

const now = new Date();
const DAY = 86_400_000;

const posting = (id: string, over: Partial<PostingInput> = {}): PostingInput => ({
  source: "himalayas",
  externalId: id,
  url: `https://himalayas.app/companies/x/jobs/${id}`,
  applyUrl: null,
  title: `Role ${id}`,
  company: `Company ${id}`,
  location: "Remote",
  remote: true,
  regions: [],
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
  salaryText: null,
  seniority: null,
  employmentType: null,
  postedAt: new Date(now.getTime() - DAY),
  description: "Build.",
  ...over,
});

async function discovered(id: string, score: number | null, over: Partial<PostingInput> = {}) {
  const p = posting(id, over);
  await recordPosting(db, {
    posting: p,
    screen: screenPosting(DEFAULT_SEARCH_SETTINGS, p, now),
    runId,
  });
  const [row] = await db.select().from(postings).where(eq(postings.externalId, id));
  const jobId = row?.jobId ?? "";
  if (score !== null)
    await saveTriage(db, jobId, { score, reason: `score ${score}`, profileVersion: 0 });
  return jobId;
}

async function assessed(title: string, fitLevel: "strong" | "weak") {
  const { approval } = await proposeProfileChange(db, {
    threadId: "t",
    proposal: {
      changes: [{ op: "add", kind: "hard_requirement", text: `Remote ${title}` }],
      reason: "test profile",
    },
  });
  await decideApproval(db, {
    approvalId: approval.id,
    threadId: "t",
    decision: "approve",
    payloadHash: approval.payloadHash,
  });
  const { job } = await upsertJob(db, { company: `Chat ${title}`, title });
  const { source } = await addSource(db, {
    jobId: job.id,
    kind: "pasted",
    provider: "user",
    content: `# ${title}`,
  });
  const factId = (await db.query.profileFacts.findFirst())?.id ?? "";
  await saveDraft(db, {
    jobId: job.id,
    assessment: {
      overview: "o",
      fitBasis: "with_profile",
      fitLevel,
      strengths: [{ text: "s", evidence: "official", sourceIds: [source.id] }],
      weaknesses: [{ text: "fit", evidence: "inference", profileFactIds: [factId] }],
      recommendation: { verdict: "pursue", rationale: "r" },
    },
  });
  return job.id;
}

describe("listJobsPage", () => {
  it("pages, counts the total, and keeps hidden jobs out", async () => {
    for (let i = 0; i < 5; i++) await discovered(`p${i}`, 70);
    await discovered("hidden", 20);
    const page = await listJobsPage(db, { tab: "active", sort: "latest", limit: 2, offset: 2 });
    expect(page.total).toBe(5);
    expect(page.jobs).toHaveLength(2);
  });

  it("ranks assessed and triaged jobs on one scale for best fit, unscored last", async () => {
    const strong = await assessed("Strong", "strong");
    const weak = await assessed("Weak", "weak");
    const t90 = await discovered("t90", 90);
    const t70 = await discovered("t70", 70);
    const pending = await discovered("pending", null);
    const page = await listJobsPage(db, { tab: "active", sort: "fit", limit: 10, offset: 0 });
    expect(page.jobs.map((j) => j.id)).toEqual([strong, t90, t70, weak, pending]);
  });

  it("filters by score, age and top; keeps search order for latest", async () => {
    const a = await discovered("a", 90, { postedAt: new Date(now.getTime() - 2 * DAY) });
    const b = await discovered("b", 65, {
      source: "linkedin",
      postedAt: new Date(now.getTime() - 10 * DAY),
    });
    const ids = (q: Parameters<typeof listJobsPage>[1]) =>
      listJobsPage(db, q).then((r) => r.jobs.map((j) => j.id));
    const base = { tab: "active" as const, sort: "latest" as const, limit: 10, offset: 0 };
    expect(await ids({ ...base, minScore: 80 })).toEqual([a]);
    expect(await ids({ ...base, postedMaxDays: 7 })).toEqual([a]);
    expect(await ids({ ...base, postedMinDays: 7, postedMaxDays: 14 })).toEqual([b]);
    expect(await ids({ ...base, postedMinDays: 14 })).toEqual([]);
    await setJobTop(db, b, true);
    expect(await ids({ ...base, top: true })).toEqual([b]);
    expect(await ids({ ...base, ids: [b, a] })).toEqual([b, a]);
    expect(await ids({ ...base, ids: [] })).toEqual([]);
  });

  it("counts tabs in SQL with the same filters", async () => {
    const a = await discovered("a", 90);
    await discovered("b", 70);
    const c = await discovered("c", 70);
    const d = await discovered("d", 75);
    await setJobStatus(db, a, "shortlisted");
    await setJobStatus(db, c, "dismissed");
    await setJobStatus(db, d, "seen");
    const counts = await jobTabCounts(db, {});
    expect(counts).toMatchObject({
      active: 3,
      new: 1,
      seen: 1,
      shortlisted: 1,
      archived: 1,
      dismissed: 0,
    });
    expect((await jobTabCounts(db, { minScore: 80 })).active).toBe(1);
    const page = await listJobsPage(db, { tab: "seen", sort: "fit", limit: 10, offset: 0 });
    expect(page.jobs.map((j) => j.id)).toEqual([d]);
  });
});

describe("tags", () => {
  const facts = (over: Partial<ListingFacts> = {}): ListingFacts => ({
    workMode: "remote",
    workModeQuote: "Remote",
    remoteScope: "unspecified",
    scopeQuote: null,
    places: [{ place: "Hungary", basis: "residence", quote: "Hungary" }],
    signals: [],
    openSignals: [],
    officeDays: null,
    salary: null,
    levels: [],
    languages: [{ name: "Golang", required: true, quote: "Go" }],
    roleFocus: [],
    aiFocus: null,
    travel: null,
    employmentType: null,
    timezone: null,
    recruiter: null,
    headerPlaces: [],
    levelFrom: null,
    ...over,
  });
  const values = (tags: { kind: string; value: string }[], kind: string) =>
    tags
      .filter((t) => t.kind === kind)
      .map((t) => t.value)
      .sort();

  it("derives tags when facts are saved, filters and counts on them", async () => {
    const a = await discovered("a", 90, { title: "Senior Backend Engineer" });
    const b = await discovered("b", 90, { title: "Staff AI Engineer" });
    await discovered("c", 90, { title: "Frontend Developer" });
    await saveFacts(db, a, { facts: facts(), version: FACTS_VERSION, decision: null });
    await saveFacts(db, b, {
      facts: facts({ languages: [], aiFocus: { quote: "LLM" } }),
      version: FACTS_VERSION,
      decision: null,
    });
    const page = await listJobsPage(db, { tab: "active", sort: "latest", limit: 10, offset: 0 });
    const tagsOf = (id: string) => page.jobs.find((j) => j.id === id)?.tags ?? [];
    expect(values(tagsOf(a), "tech")).toEqual(["Go"]);
    expect(values(tagsOf(a), "country")).toEqual(["Hungary"]);
    expect(values(tagsOf(b), "ai")).toEqual(["yes"]);

    const ids = (tags: Record<string, string[]>) =>
      listJobsPage(db, { tab: "active", sort: "latest", limit: 10, offset: 0, tags }).then((r) =>
        r.jobs.map((j) => j.id).sort(),
      );
    expect(await ids({ level: ["senior", "staff"] })).toEqual([a, b].sort());
    expect(await ids({ level: ["senior", "staff"], ai: ["yes"] })).toEqual([b]);
    expect(await ids({ tech: ["Go"] })).toEqual([a]);

    const facets = await jobListFacets(db, { tab: "active" });
    expect(facets.level).toEqual(
      expect.arrayContaining([
        { value: "senior", count: 1 },
        { value: "staff", count: 1 },
      ]),
    );
    expect(facets.category?.find((f) => f.value === "frontend")?.count).toBe(1);
  });

  it("keeps the user's corrections when facts are read again, and back to the listing", async () => {
    const a = await discovered("a", 90, { title: "Senior Backend Engineer" });
    await saveFacts(db, a, { facts: facts(), version: FACTS_VERSION, decision: null });
    const set = await setJobTagOverride(db, a, "level", ["staff", "nonsense"]);
    expect(values(set?.tags ?? [], "level")).toEqual(["staff"]);
    await saveFacts(db, a, { facts: facts(), version: FACTS_VERSION, decision: null });
    expect(values((await jobTagsOf(db, a)).tags, "level")).toEqual(["staff"]);
    const reset = await setJobTagOverride(db, a, "level", null);
    expect(values(reset?.tags ?? [], "level")).toEqual(["senior"]);
    expect(reset?.overrides).toBeNull();
  });

  it("rebuilds outdated tags at startup", async () => {
    const a = await discovered("a", 90, { title: "Founding Engineer" });
    await db.update(jobs).set({ tagsVersion: null }).where(eq(jobs.id, a));
    expect(await rebuildJobTags(db)).toBeGreaterThanOrEqual(1);
    expect(values((await jobTagsOf(db, a)).tags, "level")).toEqual(["founding"]);
    // The board marked it remote: no facts yet, still a remote job.
    expect(values((await jobTagsOf(db, a)).tags, "work_mode")).toEqual(["remote"]);
  });

  it("tags a job from a title filled in later", async () => {
    const url = "https://example.com/jobs/untitled";
    const { job } = await upsertJob(db, { company: "Acme", canonicalUrl: url });
    expect(values((await jobTagsOf(db, job.id)).tags, "level")).toEqual(["unspecified"]);
    await upsertJob(db, { company: "Acme", canonicalUrl: url, title: "Staff Platform Engineer" });
    const { tags } = await jobTagsOf(db, job.id);
    expect(values(tags, "level")).toEqual(["staff"]);
    expect(values(tags, "category")).toEqual(["infra_platform"]);
  });
});

describe("screened out, keep anyway, bulk, re-triage", () => {
  it("lists below-threshold jobs and dropped postings; keeping makes them visible", async () => {
    const low = await discovered("low", 20);
    await discovered("intern", null, { title: "Software Intern" });
    const below = await belowThresholdJobs(db, { limit: 10 });
    expect(below.jobs.map((j) => j.id)).toEqual([low]);
    const dropped = await screenedOutPostings(db, { since: new Date(0), limit: 10 });
    expect(dropped.total).toBe(1);
    expect(dropped.postings[0]?.reasons).toEqual(['title contains "intern"']);

    await keepJob(db, low);
    const jobId = await keepPosting(db, dropped.postings[0]?.id ?? "");
    const visible = (await listJobs(db)).map((j) => j.id);
    expect(visible).toEqual(expect.arrayContaining([low, jobId]));
    expect((await belowThresholdJobs(db, { limit: 10 })).total).toBe(0);
    expect((await screenedOutPostings(db, { since: new Date(0), limit: 10 })).total).toBe(0);
  });

  it("shows a hidden job once it is marked top, and keeps it after the mark is removed", async () => {
    const low = await discovered("low", 20);
    expect((await listJobs(db)).map((j) => j.id)).not.toContain(low);
    await setJobTop(db, low, true);
    const base = { tab: "active" as const, sort: "latest" as const, limit: 10, offset: 0 };
    expect((await listJobsPage(db, { ...base, top: true })).jobs.map((j) => j.id)).toEqual([low]);
    await setJobTop(db, low, false);
    expect((await listJobs(db)).map((j) => j.id)).toContain(low);
  });

  it("triages kept postings, and lists jobs whose postings all fail after a re-screen", async () => {
    await discovered("intern", null, { title: "Software Intern" });
    const dropped = await screenedOutPostings(db, { since: new Date(0), limit: 10 });
    const kept = await keepPosting(db, dropped.postings[0]?.id ?? "");
    expect((await jobsAwaitingTriage(db, 10)).map((j) => j.id)).toContain(kept);

    const job = await discovered("blocked", 80, { company: "Mole" });
    await db
      .update(postings)
      .set({ screenReasons: ["company Mole is blocked"] })
      .where(eq(postings.jobId, job));
    const hidden = await belowThresholdJobs(db, { limit: 10 });
    expect(hidden.jobs.find((j) => j.id === job)?.screenReasons).toEqual([
      "company Mole is blocked",
    ]);
  });

  it("sets a status on many jobs, counts assessed and per-company jobs", async () => {
    const a = await discovered("a", 80, { company: "Kite GmbH" });
    const b = await discovered("b", 80, { company: "Kite", title: "Other" });
    expect(await setJobsStatus(db, [a, b], "dismissed")).toBe(2);
    expect((await jobTabCounts(db, {})).archived).toBe(2);
    await setJobsStatus(db, [a, b], "shortlisted");
    expect(await companyJobCounts(db, ["kite"])).toEqual({ kite: 2 });
    await assessed("Strong", "strong");
    expect(await assessedJobCounts(db)).toEqual({ active: 1, stale: 0 });
  });

  it("clears triage made against an older profile so the next run redoes it", async () => {
    const a = await discovered("a", 80);
    await assessed("Strong", "strong"); // approves profile v1
    expect(await staleTriageCount(db)).toBe(1);
    expect(await resetStaleTriage(db)).toBe(1);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, a));
    expect(row?.triageScore).toBeNull();
    expect(await staleTriageCount(db)).toBe(0);
  });
});

describe("subqueries in select fields", () => {
  it("company pages flag hidden roles, digests carry assessment headlines", async () => {
    const shown = await discovered("shown", 80, { company: "Kite" });
    const hidden = await discovered("hidden", 20, { company: "Kite", title: "Hidden role" });
    const roles = await companyJobs(db, "kite");
    expect(Object.fromEntries(roles.map((r) => [r.id, r.hidden]))).toEqual({
      [shown]: false,
      [hidden]: true,
    });
  });
});

describe("location eligibility", () => {
  const US_ONLY = "US-only: you must reside in the United States.";
  const facts = (): ListingFacts => ({
    workMode: "remote",
    workModeQuote: null,
    remoteScope: "restricted",
    scopeQuote: null,
    places: [],
    signals: [],
    openSignals: [],
    officeDays: null,
    salary: null,
    levels: [],
    languages: [],
    roleFocus: [],
    aiFocus: null,
    travel: null,
    employmentType: null,
    timezone: null,
    recruiter: null,
    headerPlaces: [],
    levelFrom: null,
  });
  const decide = (eligibility: Eligibility, quote: string | null = US_ONLY) =>
    ({ eligibility, quote }) satisfies EligibilityDecision;
  const setEligibility = (jobId: string, eligibility: Eligibility | null) =>
    saveFacts(db, jobId, {
      facts: facts(),
      version: FACTS_VERSION,
      decision: eligibility ? decide(eligibility) : null,
    });

  it("hides closed and likely closed discovered jobs until kept, and lists why", async () => {
    const closed = await discovered("a", 80, { description: US_ONLY });
    const likely = await discovered("b", 80);
    const open = await discovered("c", 80);
    await setEligibility(closed, "closed");
    await setEligibility(likely, "likely_closed");
    await setEligibility(open, "unclear");
    expect((await listJobs(db)).map((j) => j.id)).toEqual([open]);
    expect((await jobTabCounts(db, {})).active).toBe(1);
    const below = await belowThresholdJobs(db, { limit: 10 });
    expect(below.jobs.map((j) => [j.id, j.eligibility, j.eligibilityQuote]).sort()).toEqual(
      [
        [closed, "closed", US_ONLY],
        [likely, "likely_closed", US_ONLY],
      ].sort(),
    );
    await keepJob(db, closed);
    expect((await listJobs(db)).map((j) => j.id).sort()).toEqual([closed, open].sort());
  });

  it("keeps chat jobs and jobs the user acted on visible", async () => {
    const { job } = await upsertJob(db, { company: "Contoso", title: "SRE" });
    await addSource(db, { jobId: job.id, kind: "pasted", provider: "user", content: US_ONLY });
    await setEligibility(job.id, "closed");
    const acted = await discovered("b", 80);
    await setEligibility(acted, "closed");
    await setJobStatus(db, acted, "shortlisted");
    expect((await listJobs(db)).map((j) => j.id).sort()).toEqual([job.id, acted].sort());
  });

  it("falls back to an older location block only until the job has a decision", async () => {
    const id = await discovered("a", 80);
    const block = { places: ["United States"], quote: "US-only", from: "triage" as const };
    await db.update(jobs).set({ locationBlock: block }).where(eq(jobs.id, id));
    expect(await listJobs(db)).toEqual([]);
    await setEligibility(id, "open");
    expect((await listJobs(db)).map((j) => j.id)).toEqual([id]);
  });

  it("leaves hidden jobs out of triage, matches to assess, email and count", async () => {
    const since = new Date(Date.now() - 60_000);
    const waiting = await discovered("w", null);
    await setEligibility(waiting, "likely_closed");
    expect(await countAwaitingTriage(db)).toBe(0);
    expect(await jobsAwaitingTriage(db, 10)).toEqual([]);

    const id = await discovered("a", 80);
    await setEligibility(id, "closed");
    const args = { since, threshold: 0, limit: 10 };
    expect(await jobsToAssess(db, args)).toEqual([]);
    expect(await digestMatches(db, args)).toEqual([]);
    expect(await newMatchCount(db)).toBe(0);
    await keepJob(db, id);
    expect((await digestMatches(db, args)).map((m) => m.id)).toEqual([id]);
  });

  it("queues jobs for extraction: acted-on first, outdated versions again, screened out never", async () => {
    const plain = await discovered("a", 80);
    const acted = await discovered("b", 80);
    await setJobStatus(db, acted, "shortlisted");
    await discovered("c", 80, { title: "Software Engineering Intern" }); // fails the screen
    const queue = await jobsAwaitingExtraction(db, { version: FACTS_VERSION, limit: 10 });
    expect(queue.map((j) => j.id)).toEqual([acted, plain]);
    await setEligibility(plain, "open");
    expect(await countAwaitingExtraction(db, FACTS_VERSION)).toBe(1);
    expect(await countAwaitingExtraction(db, FACTS_VERSION + 1)).toBe(2);
  });

  it("limits the facts backfill to jobs the list shows", async () => {
    const shown = await discovered("a", 80);
    await discovered("b", 20); // under the triage threshold: hidden
    const queue = await jobsAwaitingExtraction(db, {
      version: FACTS_VERSION,
      limit: 10,
      visibleAt: DEFAULT_SEARCH_SETTINGS.triageThreshold,
    });
    expect(queue.map((j) => j.id)).toEqual([shown]);
    expect(
      await countAwaitingExtraction(db, FACTS_VERSION, {
        visibleAt: DEFAULT_SEARCH_SETTINGS.triageThreshold,
      }),
    ).toBe(1);
  });

  it("re-derives eligibility from stored facts without a model", async () => {
    const id = await discovered("a", 80);
    await setEligibility(id, "unclear");
    expect(await rederiveEligibility(db, () => decide("closed", "Remote (US)"))).toBe(1);
    expect(await rederiveEligibility(db, () => decide("closed", "Remote (US)"))).toBe(0);
    const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    expect([row?.eligibility, row?.eligibilityQuote]).toEqual(["closed", "Remote (US)"]);
    await rederiveEligibility(db, () => null);
    expect((await listJobs(db)).map((j) => j.id)).toEqual([id]);
  });
});
