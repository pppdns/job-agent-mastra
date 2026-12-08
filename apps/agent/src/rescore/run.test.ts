import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addSource,
  createDb,
  currentProfile,
  type Db,
  decideApproval,
  getJobDetail,
  listJobs,
  migrateDb,
  proposeProfileChange,
  saveDraft,
  setJobStatus,
  upsertJob,
} from "@copilot/db";
import type { Agent } from "@mastra/core/agent";
import { beforeEach, describe, expect, it } from "vitest";
import { assessJob, type RescoreEvent, runRescore } from "./run";

// Mock model (LLM_MODE=mock): answers structured output with a with_profile assessment.
let db: Db;
let events: RescoreEvent[];

const deps = (over = {}) => ({
  db,
  emit: async (e: RescoreEvent) => {
    events.push(e);
  },
  ...over,
});

async function savedJob(title: string, withListing = true) {
  const { job } = await upsertJob(db, { company: "Northwind Robotics", title });
  const content = withListing ? `# ${title}\n\nBuild the platform.` : "x";
  const { source } = await addSource(db, {
    jobId: job.id,
    kind: "pasted",
    provider: "user",
    content,
  });
  await saveDraft(db, {
    jobId: job.id,
    assessment: {
      overview: "Old",
      fitBasis: "role_only",
      strengths: [{ text: "Listing read", evidence: "official", sourceIds: [source.id] }],
      recommendation: { verdict: "investigate_further", rationale: "Old." },
    },
  });
  return job.id;
}

async function approveProfileFact(text: string) {
  const { approval } = await proposeProfileChange(db, {
    threadId: "chat-a",
    proposal: { changes: [{ op: "add", kind: "hard_requirement", text }], reason: "User said so" },
  });
  await decideApproval(db, {
    approvalId: approval.id,
    threadId: "chat-a",
    decision: "approve",
    payloadHash: approval.payloadHash,
  });
}

beforeEach(async () => {
  db = createDb(`file:${join(mkdtempSync(join(tmpdir(), "rescore-")), "t.db")}`);
  await migrateDb(db);
  events = [];
});

describe("runRescore", () => {
  it("re-scores only stale jobs, one draft each, against the current profile", async () => {
    const a = await savedJob("Platform Engineer");
    const b = await savedJob("SRE");
    await approveProfileFact("Remote only");
    const fresh = await savedJob("Data Engineer"); // assessed under the current profile

    const result = await runRescore({}, deps({ threadId: "chat-b" }));
    expect(result.status).toBe("completed");
    expect(result.results.map((r) => r.jobId).sort()).toEqual([a, b].sort());
    expect(result.results.every((r) => r.status === "saved")).toBe(true);
    expect(result.results[0]).toMatchObject({
      before: { verdict: "investigate_further" },
      after: { verdict: "pursue", fitLevel: "good" },
    });
    const stale = (await listJobs(db)).filter((j) => j.profileStale).map((j) => j.id);
    expect(stale).toEqual([]);
    expect((await getJobDetail(db, fresh))?.draft?.version).toBe(1);
    expect(events.map((e) => e.kind)).toEqual(["start", "job", "job", "done"]);
  });

  it("skips archived jobs unless asked for by id", async () => {
    const active = await savedJob("Platform Engineer");
    const dismissed = await savedJob("SRE");
    await setJobStatus(db, dismissed, "dismissed");
    await approveProfileFact("Remote only");

    const result = await runRescore({}, deps({ threadId: "chat-b" }));
    expect(result.results.map((r) => r.jobId)).toEqual([active]);
    const byId = await runRescore({ jobIds: [dismissed] }, deps({ threadId: "chat-b" }));
    expect(byId.results.map((r) => r.jobId)).toEqual([dismissed]);
  });

  it("re-scores every active assessed job with all, stale ones first", async () => {
    const stale = await savedJob("Platform Engineer");
    await approveProfileFact("Remote only");
    const fresh = await savedJob("Data Engineer");
    const dismissed = await savedJob("SRE");
    await setJobStatus(db, dismissed, "dismissed");

    const result = await runRescore({ all: true }, deps());
    expect(events[0]).toMatchObject({ kind: "start", total: 2, skipped: 0 });
    expect(result.results.map((r) => r.jobId).sort()).toEqual([stale, fresh].sort());
    expect((await getJobDetail(db, fresh))?.draft?.version).toBe(2);
    expect((await getJobDetail(db, dismissed))?.draft?.version).toBe(1);
  });

  it("covers at most limit jobs and reports the rest as skipped; all has no cap", async () => {
    const stale = await savedJob("Platform Engineer");
    await approveProfileFact("Remote only");
    await savedJob("Data Engineer");
    await savedJob("SRE");

    const one = await runRescore({ all: true, limit: 1 }, deps());
    expect(one.skipped).toBe(2);
    expect(one.results.map((r) => r.jobId)).toEqual([stale]);

    events = [];
    const every = await runRescore({ all: true, limit: "all" }, deps());
    expect(events[0]).toMatchObject({ kind: "start", total: 3, skipped: 0 });
    expect(every.results).toHaveLength(3);
  });

  it("reports a job without a stored listing as failed and keeps going", async () => {
    const { job } = await upsertJob(db, { company: "Contoso", title: "SRE" });
    await saveDraft(db, {
      jobId: job.id,
      assessment: {
        overview: "No source",
        fitBasis: "role_only",
        recommendation: { verdict: "investigate_further", rationale: "x" },
      },
    });
    const ok = await savedJob("Platform Engineer");
    await approveProfileFact("Remote only");

    const result = await runRescore({}, deps());
    const byJob = Object.fromEntries(result.results.map((r) => [r.jobId, r.status]));
    expect(byJob).toEqual({ [job.id]: "failed", [ok]: "saved" });
  });

  it("saves nothing once the parent run is stopped", async () => {
    await savedJob("Platform Engineer");
    await approveProfileFact("Remote only");
    const controller = new AbortController();
    controller.abort();
    const result = await runRescore({}, deps({ signal: controller.signal }));
    expect(result).toMatchObject({ status: "cancelled", results: [] });
  });
});

describe("assessJob", () => {
  it("repairs fields the model sent as JSON text instead of asking again", async () => {
    const jobId = await savedJob("Platform Engineer");
    const detail = await getJobDetail(db, jobId);
    const sourceId = detail?.sources[0]?.id ?? "";
    const raw = {
      headline: "Platform role",
      overview: "Platform role at a robotics company.",
      fitBasis: "role_only",
      strengths: JSON.stringify([
        {
          label: "Platform work",
          text: "Builds the platform.",
          evidence: "official",
          sourceIds: [sourceId],
        },
      ]),
      recommendation: JSON.stringify({ verdict: "consider", rationale: "Solid platform role." }),
    };
    let calls = 0;
    const agent = {
      generate: async () => {
        calls += 1;
        throw Object.assign(new Error("Structured output validation failed: - strengths: …"), {
          details: { value: JSON.stringify(raw) },
        });
      },
    } as unknown as Agent;
    const result = await assessJob(jobId, await currentProfile(db), {
      db,
      rescorer: { agent, modelId: "test/model" },
    });
    expect(calls).toBe(1);
    expect(result.jobId).toBe(jobId);
    const saved = await getJobDetail(db, jobId);
    expect(saved?.draft?.assessment.recommendation.verdict).toBe("consider");
    expect(saved?.draft?.assessment.strengths[0]?.label).toBe("Platform work");
  });
});
