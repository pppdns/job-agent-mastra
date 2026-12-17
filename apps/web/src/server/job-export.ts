import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { type Db, latestListingSource } from "@copilot/db";
import { listingComplete, recruiterPost } from "@copilot/shared";
import { z } from "zod";

type Env = Record<string, string | undefined>;

/** What the CV generator imports (its contract; change it only together with that repo). */
export type JobExport = {
  id: string;
  url: string;
  company: string;
  title: string;
  location: string | null;
  source: { url: string | null; kind: string; retrievedAt: string };
  posting: string;
  complete: boolean;
};

const jobIdSchema = z.uuid();
const sha256 = (value: string) => createHash("sha256").update(value).digest();
const headers = { "Cache-Control": "no-store" };
const notFound = () => Response.json({ error: "Not found" }, { status: 404, headers });

/** Constant-time `Authorization: Bearer <token>` check (both sides hashed to one length). */
export function bearerMatches(authorization: string | null, token: string): boolean {
  const match = authorization?.match(/^Bearer\s+(\S+)\s*$/i);
  return Boolean(match?.[1]) && timingSafeEqual(sha256(match?.[1] ?? ""), sha256(token));
}

/**
 * `GET /api/export/jobs/<uuid>` for the local CV generator: a job's identity and the text of
 * its latest listing, nothing derived (no assessment, facts, triage or notes). Off (404) without
 * `CV_EXPORT_TOKEN`; the proxy lets it through without a session, so the bearer token is the
 * only gate.
 */
export async function jobExportResponse(
  request: Request,
  jobId: string,
  deps: { env: Env; db: () => Promise<Db> },
): Promise<Response> {
  const token = deps.env.CV_EXPORT_TOKEN;
  if (!token) return notFound();
  if (!bearerMatches(request.headers.get("authorization"), token)) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: { ...headers, "WWW-Authenticate": "Bearer" } },
    );
  }
  if (!jobIdSchema.safeParse(jobId).success) return notFound();
  const db = await deps.db();
  const job = await db.query.jobs.findFirst({ where: (jobs, { eq }) => eq(jobs.id, jobId) });
  const listing = job && (await latestListingSource(db, job.id));
  if (!job || !listing) return notFound();
  // A recruiter post names the agency as the company; the employer is what a CV is written for.
  const employer = recruiterPost(job.company, job.facts)?.employer;
  const base = (deps.env.APP_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
  const body: JobExport = {
    id: job.id,
    url: `${base}/jobs/${job.id}`,
    company: employer ?? job.company ?? "",
    title: job.title ?? "",
    location: job.location,
    source: {
      url: listing.url,
      kind: listing.kind,
      retrievedAt: listing.retrievedAt.toISOString(),
    },
    posting: listing.content,
    complete: listingComplete(listing),
  };
  return Response.json(body, { headers });
}
