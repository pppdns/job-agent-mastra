import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addSource, createDb, type Db, migrateDb, upsertJob } from "@copilot/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { bearerMatches, jobExportResponse } = await import("./job-export");

const TOKEN = "t".repeat(64);
const env = { CV_EXPORT_TOKEN: TOKEN, APP_BASE_URL: "https://copilot.example/" };
const longPosting = `# Senior Platform Engineer\n\n${Array.from(
  { length: 30 },
  (_, i) => `- You will build and run service ${i}, with 5+ years of experience.`,
).join("\n")}`;

let db: Db;
beforeEach(async () => {
  db = createDb(`file:${join(mkdtempSync(join(tmpdir(), "export-")), "test.db")}`);
  await migrateDb(db);
});

const get = (
  jobId: string,
  options: { token?: string | null; env?: Record<string, string> } = {},
) => {
  const token = options.token === undefined ? TOKEN : options.token;
  const request = new Request(`http://app.test/api/export/jobs/${jobId}`, {
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  });
  return jobExportResponse(request, jobId, { env: options.env ?? env, db: async () => db });
};

async function savedJob(
  content = longPosting,
  provider: "user" | "tavily" = "user",
  title = "Senior Platform Engineer",
) {
  const url = `https://jobs.example/northwind/${encodeURIComponent(title)}`;
  const { job } = await upsertJob(db, {
    company: "Northwind Robotics",
    title,
    location: "Budapest",
    canonicalUrl: url,
  });
  await addSource(db, {
    jobId: job.id,
    kind: provider === "user" ? "pasted" : "ats",
    provider,
    url: provider === "user" ? null : url,
    content,
    retrievedAt: new Date("2026-12-01T10:00:00Z"),
  });
  return job;
}

describe("GET /api/export/jobs/<id>", () => {
  it("returns the job and its latest listing text, nothing derived", async () => {
    const job = await savedJob();
    // A later research page is not the listing.
    await addSource(db, {
      jobId: job.id,
      kind: "web",
      provider: "tavily",
      url: "https://news.example/northwind",
      content: "research page",
      retrievedAt: new Date("2026-12-02T10:00:00Z"),
    });
    const response = await get(job.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(await response.json()).toEqual({
      id: job.id,
      url: `https://copilot.example/jobs/${job.id}`,
      company: "Northwind Robotics",
      title: "Senior Platform Engineer",
      location: "Budapest",
      source: { url: null, kind: "pasted", retrievedAt: "2026-12-01T10:00:00.000Z" },
      posting: longPosting,
      complete: true,
      quality: { words: 360, issues: [] },
    });
  });

  it("flags short text incomplete and says why", async () => {
    const pasted = await savedJob("Senior Platform Engineer at Northwind. Apply now.");
    const body = await (await get(pasted.id)).json();
    expect(body.complete).toBe(false);
    expect(body.quality).toEqual({ words: 7, issues: ["stub"] });
  });

  it("sends a page read without its chrome", async () => {
    const page = `[Skip to main content](https://x.example)\n\nWe use cookies to improve this site.\n\nAccept Cookies\n\n${longPosting}\n\n## Apply for this job\n\nFirst Name\n\nPowered by`;
    const job = await savedJob(page, "tavily", "SRE");
    const body = await (await get(job.id)).json();
    expect(body.posting).toBe(longPosting);
    expect(body.complete).toBe(true);
  });

  it("names the employer, not the agency, for a recruiter post", async () => {
    const job = await savedJob();
    const facts = { recruiter: { employer: "Acme", quote: "our client Acme" } };
    await db.$client.execute({
      sql: "UPDATE app_jobs SET facts = ? WHERE id = ?",
      args: [JSON.stringify(facts), job.id],
    });
    expect((await (await get(job.id)).json()).company).toBe("Acme");
  });

  it("falls back to the request origin without APP_BASE_URL", async () => {
    const job = await savedJob();
    const body = await (await get(job.id, { env: { CV_EXPORT_TOKEN: TOKEN } })).json();
    expect(body.url).toBe(`http://app.test/jobs/${job.id}`);
  });

  it("answers 401 to a missing or wrong token", async () => {
    const job = await savedJob();
    const missing = await get(job.id, { token: null });
    expect(missing.status).toBe(401);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect((await get(job.id, { token: "wrong" })).status).toBe(401);
    // A wrong token learns nothing about which ids exist.
    expect((await get("not-a-uuid", { token: "wrong" })).status).toBe(401);
  });

  it("answers 404 to an unknown or malformed job id", async () => {
    expect((await get(crypto.randomUUID())).status).toBe(404);
    expect((await get("not-a-uuid")).status).toBe(404);
  });

  it("is off (404) without CV_EXPORT_TOKEN, whatever the request sends", async () => {
    const job = await savedJob();
    expect((await get(job.id, { env: {} })).status).toBe(404);
    expect((await get(job.id, { env: { CV_EXPORT_TOKEN: "" }, token: "" })).status).toBe(404);
  });
});

describe("bearerMatches", () => {
  it("accepts only the exact bearer token", () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(bearerMatches(TOKEN, TOKEN)).toBe(false);
    expect(bearerMatches("Bearer ", TOKEN)).toBe(false);
    expect(bearerMatches(null, TOKEN)).toBe(false);
  });
});
