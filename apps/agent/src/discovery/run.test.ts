import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDb,
  type Db,
  finishDiscoveryRun,
  getDiscoveryRun,
  listJobs,
  migrateDb,
  rawItemsOf,
  recordSourceResult,
  saveSearchSettings,
  startDiscoveryRun,
} from "@copilot/db";
import {
  DEFAULT_SEARCH_SETTINGS,
  type DiscoverySource,
  type PostingInput,
  type SearchSettings,
} from "@copilot/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { claimDiscoveryRun, finishDiscovery, runDiscoverySources } from "./run";
import type { FetchContext, JobSource } from "./types";

let db: Db;
beforeEach(async () => {
  db = createDb(`file:${join(mkdtempSync(join(tmpdir(), "discover-")), "test.db")}`);
  await migrateDb(db);
});

const now = new Date();

const posting = (source: DiscoverySource, over: Partial<PostingInput> = {}): PostingInput => ({
  source,
  externalId: `${source}-1`,
  url: `https://example.com/${source}/1`,
  applyUrl: null,
  title: "Founding Engineer",
  company: "Quillfeather Health",
  location: null,
  remote: null,
  regions: [],
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
  salaryText: null,
  seniority: null,
  employmentType: null,
  postedAt: new Date(now.getTime() - 86_400_000),
  description: "Build it.",
  ...over,
});

type Stub = JobSource & { contexts: FetchContext[] };

function stub(
  id: DiscoverySource,
  behaviour: (c: FetchContext) => Promise<{
    postings: PostingInput[];
    costUsd?: number;
    partial?: string;
    doneSearches?: string[];
    invalid?: number;
  }>,
  options: { paid?: boolean; unavailable?: string } = {},
): Stub {
  const contexts: FetchContext[] = [];
  return {
    id,
    paid: options.paid ?? id === "linkedin",
    unavailable: () => options.unavailable ?? null,
    contexts,
    async fetch(c) {
      contexts.push(c);
      const r = await behaviour(c);
      return { invalid: 0, ...r, costUsd: r.costUsd ?? 0 };
    },
  };
}

async function run(sources: Partial<Record<DiscoverySource, JobSource>>, lookbackDays?: number) {
  const claim = await claimDiscoveryRun(db, { trigger: "manual", lookbackDays });
  if (!claim.runId) throw new Error("not claimed");
  const results = await runDiscoverySources(db, claim.runId, sources);
  await finishDiscovery(db, claim.runId, results);
  return { runId: claim.runId, results };
}

const saveSettings = (over: Partial<SearchSettings>) =>
  saveSearchSettings(db, { ...DEFAULT_SEARCH_SETTINGS, ...over });

describe("runDiscoverySources", () => {
  it("stores, screens and dedupes postings from every source, counting outcomes", async () => {
    const himalayas = stub("himalayas", async () => ({
      postings: [
        posting("himalayas"),
        posting("himalayas", { externalId: "h-2", title: "Sales Engineer", company: "Kite" }),
      ],
    }));
    const linkedin = stub("linkedin", async () => ({
      postings: [posting("linkedin", { company: "Quillfeather Health GmbH" })],
      costUsd: 0.02,
    }));
    const { runId, results } = await run({ himalayas, linkedin });
    expect(results).toMatchObject([
      { source: "himalayas", status: "ok", fetched: 2, newJobs: 1, filtered: 1, merged: 0 },
      { source: "linkedin", status: "ok", fetched: 1, newJobs: 0, merged: 1, costUsd: 0.02 },
    ]);
    expect(await listJobs(db)).toHaveLength(1);
    expect(await getDiscoveryRun(db, runId)).toMatchObject({
      status: "completed",
      estimatedUsd: 0.02,
    });
  });

  it("keeps going when one source fails, and fails the run only when all do", async () => {
    const boom = stub("linkedin", async () => {
      throw new Error("Apify run run1 failed");
    });
    const ok = stub("himalayas", async () => ({ postings: [posting("himalayas")] }));
    const first = await run({ himalayas: ok, linkedin: boom });
    expect(first.results.map((r) => r.status)).toEqual(["ok", "failed"]);
    expect((await getDiscoveryRun(db, first.runId))?.status).toBe("completed");

    const alsoBoom = stub("himalayas", async () => {
      throw new Error("down");
    });
    const second = await run({ himalayas: alsoBoom, linkedin: boom });
    expect((await getDiscoveryRun(db, second.runId))?.status).toBe("failed");
  });

  it("fails a source whose every item failed parsing, keeping its cost", async () => {
    const changed = stub("weworkremotely", async () => ({ postings: [], invalid: 600 }));
    const empty = stub("remoteok", async () => ({ postings: [] }));
    const paid = stub("linkedin", async () => ({ postings: [], invalid: 3, costUsd: 0.2 }), {
      paid: true,
    });
    const { results } = await run({ weworkremotely: changed, remoteok: empty, linkedin: paid });
    expect(results.map((r) => [r.source, r.status])).toEqual([
      ["weworkremotely", "failed"],
      ["remoteok", "ok"],
      ["linkedin", "failed"],
    ]);
    expect(results[0]).toMatchObject({
      invalid: 600,
      message: "every item failed parsing (600); the board's format may have changed",
    });
    expect(results[2]?.costUsd).toBe(0.2);
  });

  it("skips sources that are off, unavailable, or over the monthly Apify budget", async () => {
    await saveSettings({
      sources: {
        ...DEFAULT_SEARCH_SETTINGS.sources,
        himalayas: { ...DEFAULT_SEARCH_SETTINGS.sources.himalayas, enabled: false },
      },
      apifyMonthlyBudgetUsd: 1,
    });
    const earlier = await startDiscoveryRun(db, { trigger: "schedule" });
    await recordSourceResult(db, earlier?.id ?? "", {
      source: "linkedin",
      status: "ok",
      fetched: 1,
      invalid: 0,
      seen: 0,
      filtered: 0,
      newJobs: 1,
      merged: 0,
      costUsd: 1,
      durationMs: 1,
    });
    await finishDiscoveryRun(db, earlier?.id ?? "", "completed");
    const linkedin = stub("linkedin", async () => ({ postings: [] }));
    const { results } = await run({
      himalayas: stub("himalayas", async () => ({ postings: [] })),
      linkedin,
    });
    expect(results).toMatchObject([
      { source: "himalayas", status: "skipped", message: "turned off in search settings" },
      { source: "linkedin", status: "skipped", message: expect.stringContaining("budget") },
    ]);
    expect(linkedin.contexts).toHaveLength(0);

    const missingKey = stub("linkedin", async () => ({ postings: [] }), {
      unavailable: "APIFY_API_KEY is not set",
    });
    await saveSettings({});
    const again = await run({
      himalayas: stub("himalayas", async () => ({ postings: [] })),
      linkedin: missingKey,
    });
    expect(again.results[1]).toMatchObject({
      status: "skipped",
      message: "APIFY_API_KEY is not set",
    });
  });

  it("continues from the last good run, or looks back the backfill window with raised caps", async () => {
    // A source that runs every time (Himalayas waits 20 h between runs by default).
    const feed = stub("weworkremotely", async () => ({ postings: [] }));
    const linkedin = stub("linkedin", async () => ({ postings: [] }));
    await run({ weworkremotely: feed, linkedin });
    const firstSince = feed.contexts[0]?.since.getTime() ?? 0;
    expect(Date.now() - firstSince).toBeGreaterThan(13 * 86_400_000);

    await run({ weworkremotely: feed, linkedin });
    const secondSince = feed.contexts[1]?.since.getTime() ?? 0;
    expect(Date.now() - secondSince).toBeLessThan(2 * 3_600_000);
    expect(linkedin.contexts[1]?.maxUsd).toBeCloseTo(0.5);

    await run({ weworkremotely: feed, linkedin }, 30);
    const backfill = feed.contexts[2];
    expect(backfill?.backfill).toBe(true);
    expect(Date.now() - (backfill?.since.getTime() ?? 0)).toBeGreaterThan(29 * 86_400_000);
    expect(linkedin.contexts[2]?.maxUsd).toBeCloseTo(2);
  });

  it("continues each search that ran in a partial run from that run", async () => {
    let call = 0;
    const linkedin = stub("linkedin", async () => {
      call += 1;
      if (call === 3) return { postings: [], doneSearches: ["a", "b"] };
      return {
        postings: [],
        partial: "time limit reached",
        doneSearches: call === 1 ? ["a"] : ["b"],
      };
    });
    const first = await run({ linkedin });
    expect(linkedin.contexts[0]?.searchSince).toBeUndefined();
    expect((await getDiscoveryRun(db, first.runId))?.sources[0]?.doneSearches).toEqual(["a"]);

    const second = await run({ linkedin });
    const firstStart = (await getDiscoveryRun(db, first.runId))?.startedAt.getTime() ?? 0;
    expect(linkedin.contexts[1]?.searchSince).toEqual({ a: new Date(firstStart - 3_600_000) });

    // "a" keeps its cursor from the first run, "b" moves to the second.
    const third = await run({ linkedin });
    const secondStart = (await getDiscoveryRun(db, second.runId))?.startedAt.getTime() ?? 0;
    expect(linkedin.contexts[2]?.searchSince).toEqual({
      a: new Date(firstStart - 3_600_000),
      b: new Date(secondStart - 3_600_000),
    });

    // A good run moves the whole source past them, and stores no labels.
    expect((await getDiscoveryRun(db, third.runId))?.sources[0]?.doneSearches).toBeUndefined();
    await run({ linkedin });
    expect(linkedin.contexts[3]?.searchSince).toBeUndefined();
  });

  it("runs daily boards once a day by default", async () => {
    const himalayas = stub("himalayas", async () => ({ postings: [] }));
    const wellfound = stub("wellfound", async () => ({ postings: [] }), { paid: true });
    const linkedin = stub("linkedin", async () => ({ postings: [] }), { paid: true });
    await run({ himalayas, wellfound, linkedin });
    const { results } = await run({ himalayas, wellfound, linkedin });
    expect(Object.fromEntries(results.map((r) => [r.source, r.status]))).toEqual({
      himalayas: "skipped",
      wellfound: "skipped",
      linkedin: "ok",
    });
    expect(linkedin.contexts).toHaveLength(2);
  });

  it("runs the career-sites feed at most once a day, except for a backfill", async () => {
    const careersites = stub("careersites", async () => ({ postings: [] }), { paid: true });
    await run({ careersites });
    const { results } = await run({ careersites });
    expect(results[0]).toMatchObject({
      status: "skipped",
      message: "last good run 0 h ago (runs at most every 20 h)",
    });
    await run({ careersites }, 7);
    expect(careersites.contexts).toHaveLength(2);
    // More skipped runs than the recent-run window still don't trigger another pull.
    for (let i = 0; i < 20; i++) await run({ careersites });
    expect(careersites.contexts).toHaveLength(2);
  });

  it("merges the same ATS job from two boards under different URL forms", async () => {
    const uuid = "9f47da32-dd07-46ea-94ea-1e77d661af92";
    const careersites = stub(
      "careersites",
      async () => ({
        postings: [
          posting("careersites", {
            url: `https://jobs.ashbyhq.com/quillfeather/${uuid}`,
            applyUrl: `https://jobs.ashbyhq.com/quillfeather/${uuid}`,
            title: "Founding Engineer (Remote, EU)",
          }),
        ],
      }),
      { paid: true },
    );
    const hiringcafe = stub(
      "hiringcafe",
      async () => ({
        postings: [
          posting("hiringcafe", {
            applyUrl: `https://jobs.ashbyhq.com/quillfeather/${uuid}/application`,
          }),
        ],
      }),
      { paid: true },
    );
    const { results } = await run({ hiringcafe, careersites });
    expect(results.map((r) => [r.newJobs, r.merged])).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(await listJobs(db)).toHaveLength(1);
  });

  it("keeps raw items and Apify run ids for later parser checks", async () => {
    const linkedin: JobSource = {
      id: "linkedin",
      paid: true,
      unavailable: () => null,
      fetch: async () => ({
        postings: [posting("linkedin")],
        invalid: 1,
        costUsd: 0.01,
        raw: { invalid: [{ broken: true }], sample: [{ id: "linkedin-1" }] },
        providerRuns: [{ label: '"AI Engineer"', runId: "run1", datasetId: "ds1" }],
      }),
    };
    const { results } = await run({ linkedin });
    expect(results[0]?.providerRuns).toEqual([
      { label: '"AI Engineer"', runId: "run1", datasetId: "ds1" },
    ]);
    expect((await rawItemsOf(db, "linkedin")).map((r) => r.item)).toEqual(
      expect.arrayContaining([{ broken: true }, { id: "linkedin-1" }]),
    );
  });

  it("passes known board ids so paid sources can skip them", async () => {
    const first = stub("linkedin", async () => ({ postings: [posting("linkedin")] }));
    const none = stub("himalayas", async () => ({ postings: [] }));
    await run({ himalayas: none, linkedin: first });
    await run({ himalayas: none, linkedin: first });
    expect(first.contexts[1]?.knownIds).toEqual(["linkedin-1"]);
  });

  it("refuses a second run while one is running", async () => {
    expect((await claimDiscoveryRun(db, { trigger: "manual" })).runId).not.toBeNull();
    expect(await claimDiscoveryRun(db, { trigger: "schedule" })).toEqual({
      runId: null,
      skipped: "another discovery run is running",
    });
  });
});
