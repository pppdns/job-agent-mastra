import { join } from "node:path";
import { createClient } from "@libsql/client";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { backfillAtsKeys, backfillCompanyKeys, backfillPostedDates } from "./jobs";
import { findWorkspaceRoot, resolveDatabaseUrl } from "./paths";
import * as schema from "./schema";
import { rebuildJobTags } from "./tags";

export * from "./assessments";
export * from "./ats";
export * from "./claims";
export * from "./discovery";
export * from "./facts";
export { AssessmentError, hashPayload } from "./hash";
export * from "./job-list";
export * from "./jobs";
export * from "./listings";
export { findWorkspaceRoot, resolveDatabaseUrl, resolveObservabilityPath } from "./paths";
export * from "./profile";
export * from "./raw-items";
export * from "./runs";
export type {
  Approval,
  ApprovalStatus,
  Claim,
  DiscoveryRun,
  DiscoveryRunStatus,
  DiscoveryStep,
  DiscoveryTrigger,
  FunnelResult,
  Job,
  JobDraft,
  JobOrigin,
  ListingClosed,
  NewRunEvent,
  Posting,
  ProfileChangePayload,
  ProfileFact,
  Run,
  RunEvent,
  RunProgress,
  Source,
  SourceKind,
  SourceProvider,
  SourceRunResult,
  Upload,
} from "./schema";
export * as schema from "./schema";
export { DISCOVERY_STEPS } from "./schema";
export * from "./tags";
export * from "./uploads";
export { canonicalWebUrl } from "./url";

export function createDb(url: string = resolveDatabaseUrl()) {
  // Agent and web both write this file: wait for locks instead of failing with SQLITE_BUSY.
  return drizzle(createClient({ url, timeout: 5_000 }), { schema });
}

export type Db = ReturnType<typeof createDb>;

/**
 * Applies pending Drizzle migrations (idempotent), then data backfills that need app code.
 * Migrations resolve from the workspace root so bundled code finds them.
 */
export async function migrateDb(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: join(findWorkspaceRoot(), "packages/db/drizzle") });
  await backfillPostedDates(db);
  await backfillCompanyKeys(db);
  await backfillAtsKeys(db);
  await rebuildJobTags(db);
}

/**
 * Deletes every row of every app table (jobs, drafts, approvals, profile, runs…); Mastra's
 * tables stay. Only for throwaway databases (evals).
 */
export async function resetAppTables(db: Db): Promise<void> {
  const tables = await db.all<{ name: string }>(
    sql`select name from sqlite_master where type = 'table' and name glob 'app_*' and name not glob 'app_jobs_fts_*'`,
  );
  await db.run(sql`PRAGMA foreign_keys = OFF`);
  for (const { name } of tables) await db.run(sql.raw(`DELETE FROM "${name}"`));
  await db.run(sql`PRAGMA foreign_keys = ON`);
}
