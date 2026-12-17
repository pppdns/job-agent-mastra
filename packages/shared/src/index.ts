/** Single local user (see AGENTS.md: single-user local mode). */
export const LOCAL_USER_ID = "local-user";

/** Mastra agent id of the main chat agent. */
export const COPILOT_AGENT_ID = "copilot";

/** Header carrying the web → agent shared secret. */
export const AGENT_SECRET_HEADER = "x-copilot-secret";

/** Batch sizes the re-score buttons offer besides "all" (one model call per job). */
export const RESCORE_BATCH_SIZES = [25, 100, 1000] as const;

/** Batch sizes "Assess more matches" on /discovery offers (one main-model call per job). */
export const ASSESS_BATCH_SIZES = [15, 50, 200] as const;

/**
 * Most jobs one "Re-triage now" or "Read listing facts" run may take (fast model, ~$0.0035 a job
 * for facts + triage): a runaway guard, set above the whole backlog so one run covers it.
 */
export const RETRIAGE_MAX_JOBS = 25_000;

/** Jobs one re-score batch covers when no limit is given. */
export const DEFAULT_RESCORE_LIMIT = 25;

/** How many jobs a re-score batch covers: a count, or "all" (no cap). */
export type RescoreLimit = number | "all";

export * from "./assessment";
export * from "./attachment";
export * from "./job-labels";
export * from "./job-status";
export * from "./job-tags";
export * from "./listing-completeness";
export * from "./listing-facts";
export * from "./listing-page";
export * from "./listing-quality";
export * from "./location-block";
export * from "./posted-date";
export * from "./posting";
export * from "./preferences";
export * from "./profile";
export * from "./remote-scope";
export * from "./salary";
export * from "./screening";
export * from "./search-settings";
export * from "./sentry";
export * from "./triage";
