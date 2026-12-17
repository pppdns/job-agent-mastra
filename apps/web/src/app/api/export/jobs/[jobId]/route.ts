import { connection } from "next/server";
import { appDb } from "@/server/db";
import { jobExportResponse } from "@/server/job-export";

// Read-only job export for the local CV generator. Bearer token only (CV_EXPORT_TOKEN); the
// proxy skips the session check for /api/export/. See src/server/job-export.ts.
export async function GET(request: Request, ctx: RouteContext<"/api/export/jobs/[jobId]">) {
  await connection();
  const { jobId } = await ctx.params;
  return jobExportResponse(request, jobId, { env: process.env, db: appDb });
}
