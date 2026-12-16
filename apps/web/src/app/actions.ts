"use server";

import { randomUUID } from "node:crypto";
import {
  type ApprovalView,
  AssessmentError,
  countAwaitingTriage,
  currentPreferences,
  type Db,
  type DecisionError,
  decideApproval,
  editPreferences,
  editProfile,
  getApprovalView,
  getSearchSettings,
  keepJob,
  keepPosting,
  LISTING_SCOPES,
  listJobs,
  markJobSeen,
  rederiveEligibility,
  reorderBoardColumn,
  rescreenPostings,
  resetStaleTriage,
  saveSearchSettings,
  setInterviewRounds,
  setJobArchived,
  setJobLabels,
  setJobNotes,
  setJobStatus,
  setJobsStatus,
  setJobTagOverride,
  setJobTitle,
  setJobTop,
} from "@copilot/db";
import {
  ASSESS_BATCH_SIZES,
  acceptedOfficePlaces,
  DISCOVERY_SOURCES,
  type DiscoverySource,
  eligibilityFor,
  JOB_STATUSES,
  type JobLabel,
  jobLabelSchema,
  MAX_INTERVIEW_ROUNDS,
  MAX_JOB_NOTES_CHARS,
  MAX_JOB_TITLE_CHARS,
  PIPELINE_STATUSES,
  RESCORE_BATCH_SIZES,
  RESEARCH_TOPICS,
  RETRIAGE_MAX_JOBS,
  type RescoreLimit,
  researchRequestText,
  type SearchSettings,
  screenPosting,
  searchSettingsSchema,
  TAG_KINDS,
  type TagKind,
} from "@copilot/shared";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { PROFILE_PAGE_THREAD, threadIdSchema, threadTitleSchema } from "@/lib/chat-schema";
import { agentFetch } from "@/server/agent";
import { toAgentChatBody } from "@/server/chat-body";
import { appDb } from "@/server/db";
import { deleteThread, renameThread, setThreadArchived } from "@/server/threads";

export async function renameChat(threadId: string, title: string): Promise<void> {
  await renameThread(threadIdSchema.parse(threadId), threadTitleSchema.parse(title));
  refresh();
}

export async function deleteChat(threadId: string): Promise<void> {
  await deleteThread(threadIdSchema.parse(threadId));
  refresh();
}

export async function setChatArchived(threadId: string, archived: boolean): Promise<void> {
  await setThreadArchived(threadIdSchema.parse(threadId), z.boolean().parse(archived));
  refresh();
}

const jobIdSchema = z.string().min(1).max(64);

/** The user's own pipeline status for a job (closing statuses archive it). */
export async function setJobStatusAction(jobId: string, status: string): Promise<void> {
  await setJobStatus(await appDb(), jobIdSchema.parse(jobId), z.enum(JOB_STATUSES).parse(status));
  refresh();
}

export async function setJobArchivedAction(jobId: string, archived: boolean): Promise<void> {
  await setJobArchived(await appDb(), jobIdSchema.parse(jobId), z.boolean().parse(archived));
  refresh();
}

/** Marks or unmarks a job as one of the user's top choices (a label, not a status). */
export async function setJobTopAction(jobId: string, top: boolean): Promise<void> {
  await setJobTop(await appDb(), jobIdSchema.parse(jobId), z.boolean().parse(top));
  refresh();
}

/** The user's own order of one Board column, top to bottom (`reorderBoardColumn`). */
export async function reorderBoardColumnAction(status: string, jobIds: string[]): Promise<void> {
  await reorderBoardColumn(
    await appDb(),
    z.enum(PIPELINE_STATUSES).parse(status),
    z.array(jobIdSchema).max(500).parse(jobIds),
  );
  refresh();
}

/** Renames a job (UI only; trimmed and checked in `setJobTitle`). */
export async function setJobTitleAction(jobId: string, title: string): Promise<void> {
  await setJobTitle(
    await appDb(),
    jobIdSchema.parse(jobId),
    z
      .string()
      .min(1)
      .max(MAX_JOB_TITLE_CHARS + 100)
      .parse(title),
  );
  refresh();
}

const labelsSchema = z.array(jobLabelSchema).max(50);

/** Sets the user's own labels on a job (UI only; normalized in `setJobLabels`). */
export async function setJobLabelsAction(jobId: string, labels: JobLabel[]): Promise<void> {
  await setJobLabels(await appDb(), jobIdSchema.parse(jobId), labelsSchema.parse(labels));
  refresh();
}

const tagValuesSchema = z.array(z.string().max(80)).max(60).nullable();

/**
 * The user's values for one kind of a job's tags (unknown values are dropped), or null to go
 * back to what the listing says.
 */
export async function setJobTagOverrideAction(
  jobId: string,
  kind: TagKind,
  values: string[] | null,
): Promise<void> {
  await setJobTagOverride(
    await appDb(),
    jobIdSchema.parse(jobId),
    z.enum(TAG_KINDS).parse(kind),
    tagValuesSchema.parse(values),
  );
  refresh();
}

const roundSchema = z.number().int().min(1).max(MAX_INTERVIEW_ROUNDS);

/** The current / next interview round and the total (null = unknown), set by the user. */
export async function setInterviewRoundsAction(
  jobId: string,
  round: number,
  total: number | null,
): Promise<void> {
  await setInterviewRounds(await appDb(), jobIdSchema.parse(jobId), {
    round: roundSchema.parse(round),
    total: roundSchema.nullable().parse(total),
  });
  refresh();
}

/**
 * Saves the user's note on a job. `expectedUpdatedAtMs` is the note's save time the editor
 * loaded; a note saved elsewhere since is never overwritten (`conflict`).
 */
export async function setJobNotesAction(
  jobId: string,
  notes: string,
  expectedUpdatedAtMs: number | null,
): Promise<{ status: "saved"; notesUpdatedAtMs: number | null } | { status: "conflict" }> {
  const expected = z.number().int().nonnegative().nullable().parse(expectedUpdatedAtMs);
  const result = await setJobNotes(
    await appDb(),
    jobIdSchema.parse(jobId),
    z
      .string()
      .max(MAX_JOB_NOTES_CHARS + 1_000)
      .parse(notes),
    expected === null ? null : new Date(expected),
  );
  if (result.status === "not_found") throw new Error("Job not found");
  if (result.status === "conflict") return result;
  refresh();
  return { status: "saved", notesUpdatedAtMs: result.notesUpdatedAt?.getTime() ?? null };
}

const decisionSchema = z.object({
  approvalId: z.string().min(1).max(64),
  threadId: threadIdSchema,
  decision: z.enum(["approve", "reject"]),
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
});

/**
 * The user's approve/reject click on a profile change the copilot proposed. App code enforces
 * the rules (chat, payload hash, profile freshness, idempotency); retries of a decision that
 * already went through return it again.
 */
export async function decideApprovalAction(
  input: z.infer<typeof decisionSchema>,
): Promise<{ error?: DecisionError | "invalid"; view?: ApprovalView }> {
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const db = await appDb();
  const result = await decideApproval(db, parsed.data);
  const view = await getApprovalView(db, parsed.data.approvalId);
  const visible = view && view.threadId === parsed.data.threadId ? view : undefined;
  refresh(); // the profile page and stale-profile badges read the new state
  return result.ok ? { view: visible } : { error: result.error, view: visible };
}

/**
 * The user's own edit on the profile page: applies right away as a new profile version.
 * `baseVersion` is the version the page showed; if the profile moved since, nothing changes.
 */
export async function editProfileAction(
  proposal: unknown,
  baseVersion: number,
): Promise<{ error?: string }> {
  const version = z.number().int().min(0).safeParse(baseVersion);
  if (!version.success) return { error: "Invalid profile version." };
  try {
    await editProfile(await appDb(), {
      threadId: PROFILE_PAGE_THREAD,
      proposal,
      baseVersion: version.data,
    });
  } catch (error) {
    if (error instanceof AssessmentError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

/**
 * The user's edit of the structured preferences on the profile page: a new profile version,
 * then recent postings are re-screened (the screen reads home and the work-mode places).
 */
export async function editPreferencesAction(
  preferences: unknown,
  baseVersion: number,
): Promise<{ error?: string; message?: string }> {
  const version = z.number().int().min(0).safeParse(baseVersion);
  if (!version.success) return { error: "Invalid profile version." };
  const db = await appDb();
  const old = await currentPreferences(db);
  const before = [old.home, acceptedOfficePlaces(old)];
  try {
    await editPreferences(db, {
      threadId: PROFILE_PAGE_THREAD,
      preferences,
      baseVersion: version.data,
    });
  } catch (error) {
    if (error instanceof AssessmentError) return { error: error.message };
    throw error;
  }
  const now = await currentPreferences(db);
  // Home and office places decide location eligibility: re-decide it from the stored facts.
  const moved =
    JSON.stringify([now.home, acceptedOfficePlaces(now)]) !== JSON.stringify(before)
      ? await rederiveEligibility(db, (facts) => eligibilityFor(facts, now))
      : 0;
  const message = await rescreenRecent(db);
  refresh();
  return {
    message: `Saved. ${message}${moved ? ` Location re-checked: ${moved} job${moved === 1 ? "" : "s"} changed.` : ""}`,
  };
}

// "use server" files may only export async functions.
/** The fixed messages the re-score buttons send; the copilot answers them with rescore_jobs. */
const RESCORE_MESSAGES = {
  stale: (limit: string) =>
    `Re-score my jobs that were assessed with an older profile (rescore_jobs with limit: ${limit}).`,
  all: (limit: string) =>
    `Re-score all my active jobs (rescore_jobs with all: true, limit: ${limit}).`,
} as const;

const isRescoreLimit = (limit: unknown): limit is RescoreLimit =>
  limit === "all" || (RESCORE_BATCH_SIZES as readonly unknown[]).includes(limit);

/**
 * "Re-score" on /jobs (stale jobs, or all active ones): starts the run in a new chat, then
 * opens it. The run is durable, so the chat page reconnects to it; closing our copy of the
 * stream doesn't stop it.
 */
export async function startRescoreAction(
  scope: keyof typeof RESCORE_MESSAGES,
  limit: RescoreLimit,
): Promise<{ error?: string }> {
  // Server actions are callable with any payload: reject unknown values instead of guessing.
  if (!Object.hasOwn(RESCORE_MESSAGES, scope)) return { error: "unknown re-score scope" };
  if (!isRescoreLimit(limit)) return { error: "unknown re-score batch size" };
  return startChat(RESCORE_MESSAGES[scope](limit === "all" ? '"all"' : String(limit)));
}

const researchTopicsSchema = z.array(z.enum(RESEARCH_TOPICS)).min(1).max(3);

/**
 * "Research next" on a job page: starts research on the picked topics in a new chat, then
 * opens it. The message holds only the job id (checked to exist) and topic labels.
 */
export async function startResearchAction(
  jobId: string,
  topics: string[],
): Promise<{ error?: string }> {
  const id = jobIdSchema.safeParse(jobId);
  const picked = researchTopicsSchema.safeParse(topics);
  if (!id.success || !picked.success) return { error: "Invalid research request." };
  const [job] = await listJobs(await appDb(), [id.data]);
  if (!job) return { error: "This job no longer exists." };
  return startChat(researchRequestText({ jobId: job.id, topics: [...new Set(picked.data)] }));
}

/** Sends `text` as the first message of a new chat, then opens it (the run is durable). */
async function startChat(text: string): Promise<{ error?: string }> {
  const threadId = randomUUID();
  const message = {
    id: randomUUID(),
    role: "user" as const,
    parts: [{ type: "text" as const, text }],
  };
  const upstream = await agentFetch("/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(toAgentChatBody({ threadId, message })),
  });
  await upstream.body?.cancel();
  if (!upstream.ok) return { error: "The agent server is unavailable." };
  redirect(`/c/${threadId}`);
}

export type DiscoveryActionState = { ok: boolean; message: string } | null;

const DISCOVERY_RUNS = {
  now: { body: { mode: "fetch" }, started: "Started a discovery run." },
  "backfill-7": { body: { mode: "fetch", lookbackDays: 7 }, started: "Started a 7-day backfill." },
  "backfill-30": {
    body: { mode: "fetch", lookbackDays: 30 },
    started: "Started a 30-day backfill.",
  },
  triage: { body: { mode: "triage" }, started: "Triaging the next batch of waiting jobs." },
  assess: { body: { mode: "assess" }, started: "Assessing more matches." },
  extract: {
    body: { mode: "extract" },
    started: "Reading listing facts for every job without them.",
  },
} as const;

/**
 * The /discovery buttons: "Run now", a 7- or 30-day backfill, "Triage next batch" or "Assess
 * more matches" (with the picked batch size, `assessLimit`). Each starts the discover-jobs
 * workflow (one run at a time).
 */
export async function startDiscoveryAction(
  _prev: DiscoveryActionState,
  formData: FormData,
): Promise<DiscoveryActionState> {
  const kind = z
    .enum(["now", "backfill-7", "backfill-30", "triage", "assess", "extract"])
    .catch("now")
    .parse(formData.get("run") ?? "now");
  // Server actions take any payload: only the offered batch sizes, else the smallest.
  const assessLimit =
    ASSESS_BATCH_SIZES.find((n) => n === Number(formData.get("assessLimit"))) ??
    ASSESS_BATCH_SIZES[0];
  const body = kind === "assess" ? { mode: "assess", assessLimit } : DISCOVERY_RUNS[kind].body;
  const started =
    kind === "assess" ? `Assessing up to ${assessLimit} matches.` : DISCOVERY_RUNS[kind].started;
  return startDiscoveryRun(body, started);
}

/** POSTs to the agent's `/discovery/run`; `started` is the message on success. */
async function startDiscoveryRun(body: object, started: string): Promise<DiscoveryActionState> {
  const response = await agentFetch("/discovery/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  refresh();
  if (!response) return { ok: false, message: "The agent server is not reachable." };
  if (response.status === 409) return { ok: false, message: "A discovery run is already running." };
  if (!response.ok) return { ok: false, message: `Could not start the run (${response.status}).` };
  return { ok: true, message: started };
}

/** "Check now" in Check listings on /discovery: starts the check-listings workflow on the picked scopes. */
export async function startListingCheckAction(
  _prev: DiscoveryActionState,
  formData: FormData,
): Promise<DiscoveryActionState> {
  const scopes = LISTING_SCOPES.filter((s) => formData.getAll("scope").includes(s));
  if (scopes.length === 0) return { ok: false, message: "Pick at least one group of jobs." };
  const response = await agentFetch("/listings/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scopes }),
  }).catch(() => null);
  refresh();
  if (!response) return { ok: false, message: "The agent server is not reachable." };
  if (response.status === 409) return { ok: false, message: "A listing check is already running." };
  if (!response.ok)
    return { ok: false, message: `Could not start the check (${response.status}).` };
  return { ok: true, message: "Started checking listings." };
}

/** "Stop run": cancels the running discovery run; it ends as interrupted. */
export async function stopDiscoveryAction(): Promise<DiscoveryActionState> {
  const response = await agentFetch("/discovery/stop", { method: "POST" }).catch(() => null);
  refresh();
  if (!response) return { ok: false, message: "The agent server is not reachable." };
  if (response.status === 409) return { ok: false, message: "No discovery run is running." };
  if (!response.ok) return { ok: false, message: `Could not stop the run (${response.status}).` };
  return { ok: true, message: "Stopped the run." };
}

/** One entry per line (or comma), trimmed, empties dropped. */
const lines = (value: FormDataEntryValue | null) =>
  String(value ?? "")
    .split(/\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);

const numberOr = (value: FormDataEntryValue | null, fallback: number) => {
  const n = Number(value);
  return value === null || value === "" || Number.isNaN(n) ? fallback : n;
};

/** Adds each source's "hours between runs" field (`<id>MinHoursBetweenRuns`) to its settings. */
const withSchedule = (
  formData: FormData,
  current: SearchSettings,
  sources: Partial<Record<DiscoverySource, Record<string, unknown>>>,
) =>
  Object.fromEntries(
    DISCOVERY_SOURCES.map((id) => [
      id,
      {
        ...sources[id],
        minHoursBetweenRuns: numberOr(
          formData.get(`${id}MinHoursBetweenRuns`),
          current.sources[id].minHoursBetweenRuns,
        ),
      },
    ]),
  );

/** Days of postings a settings change re-screens (older ones aren't shown anyway). */
const RESCREEN_DAYS = 60;

/**
 * Saves the search settings and re-screens recent postings at once: newly passing ones become
 * jobs, untouched discovered jobs that now fail are hidden. Age is judged as of when a posting
 * arrived, with the backfill window of the run that brought it.
 */
export async function saveSearchSettingsAction(
  _prev: DiscoveryActionState,
  formData: FormData,
): Promise<DiscoveryActionState> {
  const db = await appDb();
  const current = await getSearchSettings(db);
  const parsed = searchSettingsSchema.safeParse({
    ...current,
    queries: lines(formData.get("queries")),
    titleExclude: lines(formData.get("titleExclude")),
    blockedCompanies: lines(formData.get("blockedCompanies")),
    maxAgeDays: numberOr(formData.get("maxAgeDays"), current.maxAgeDays),
    triageThreshold: numberOr(formData.get("triageThreshold"), current.triageThreshold),
    digestThreshold: numberOr(formData.get("digestThreshold"), current.digestThreshold),
    maxAssessmentsPerRun: numberOr(
      formData.get("maxAssessmentsPerRun"),
      current.maxAssessmentsPerRun,
    ),
    maxTriagePerRun: numberOr(formData.get("maxTriagePerRun"), current.maxTriagePerRun),
    maxLlmUsdPerRun: numberOr(formData.get("maxLlmUsdPerRun"), current.maxLlmUsdPerRun),
    apifyMonthlyBudgetUsd: numberOr(
      formData.get("apifyMonthlyBudgetUsd"),
      current.apifyMonthlyBudgetUsd,
    ),
    sources: withSchedule(formData, current, {
      himalayas: {
        enabled: formData.get("himalayasEnabled") === "on",
        maxPages: numberOr(formData.get("himalayasMaxPages"), current.sources.himalayas.maxPages),
      },
      weworkremotely: {
        enabled: formData.get("weworkremotelyEnabled") === "on",
        categories: lines(formData.get("weworkremotelyCategories")),
      },
      remoteok: { enabled: formData.get("remoteokEnabled") === "on" },
      remotive: { enabled: formData.get("remotiveEnabled") === "on" },
      nodesk: {
        enabled: formData.get("nodeskEnabled") === "on",
        categories: lines(formData.get("nodeskCategories")),
      },
      ...Object.fromEntries(
        (["ycombinator", "jobgether", "dice", "builtin", "hiringcafe"] as const).map((id) => [
          id,
          {
            enabled: formData.get(`${id}Enabled`) === "on",
            limitPerSearch: numberOr(
              formData.get(`${id}LimitPerSearch`),
              current.sources[id].limitPerSearch,
            ),
            maxUsdPerRun: numberOr(
              formData.get(`${id}MaxUsdPerRun`),
              current.sources[id].maxUsdPerRun,
            ),
          },
        ]),
      ),
      wellfound: {
        enabled: formData.get("wellfoundEnabled") === "on",
        roles: lines(formData.get("wellfoundRoles")),
        maxUsdPerRun: numberOr(
          formData.get("wellfoundMaxUsdPerRun"),
          current.sources.wellfound.maxUsdPerRun,
        ),
      },
      careersites: {
        enabled: formData.get("careersitesEnabled") === "on",
        limit: numberOr(formData.get("careersitesLimit"), current.sources.careersites.limit),
        maxUsdPerRun: numberOr(
          formData.get("careersitesMaxUsdPerRun"),
          current.sources.careersites.maxUsdPerRun,
        ),
      },
      linkedin: {
        enabled: formData.get("linkedinEnabled") === "on",
        locations: lines(formData.get("linkedinLocations")),
        limitPerSearch: numberOr(
          formData.get("linkedinLimitPerSearch"),
          current.sources.linkedin.limitPerSearch,
        ),
        maxUsdPerRun: numberOr(
          formData.get("linkedinMaxUsdPerRun"),
          current.sources.linkedin.maxUsdPerRun,
        ),
      },
    }),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      message: `Not saved: ${issue?.path.join(".") || "settings"}: ${issue?.message}`,
    };
  }
  await saveSearchSettings(db, parsed.data);
  const message = await rescreenRecent(db);
  refresh();
  return { ok: true, message: `Saved. ${message}` };
}

/**
 * Re-screens recent postings with the current settings and preferences: newly passing ones
 * become jobs, untouched discovered jobs that now fail are hidden. Age is judged as of when a
 * posting arrived, with the backfill window of the run that brought it.
 */
async function rescreenRecent(db: Db): Promise<string> {
  const [settings, preferences] = await Promise.all([
    getSearchSettings(db),
    currentPreferences(db),
  ]);
  const result = await rescreenPostings(
    db,
    (posting, intake) =>
      screenPosting(
        { ...settings, preferences },
        posting,
        intake.seenAt,
        Math.max(settings.maxAgeDays, intake.lookbackDays ?? 0),
      ),
    new Date(Date.now() - RESCREEN_DAYS * 86_400_000),
  );
  const changes = [
    result.promoted && `${result.promoted} new job${result.promoted === 1 ? "" : "s"} let through`,
    result.hidden && `${result.hidden} hidden`,
    result.shown && `${result.shown} shown again`,
  ].filter(Boolean);
  return `Re-screened ${result.checked} recent postings${changes.length ? `: ${changes.join(", ")}` : ", nothing changed"}.`;
}

/** The user opened a discovered job: it no longer counts as a new match. */
export async function markJobSeenAction(jobId: string): Promise<void> {
  await markJobSeen(await appDb(), jobIdSchema.parse(jobId));
  refresh();
}

const jobIdsSchema = z.array(jobIdSchema).min(1).max(200);

/** Bulk Shortlist / Dismiss from the job list. */
export async function setJobsStatusAction(jobIds: string[], status: string): Promise<number> {
  const changed = await setJobsStatus(
    await appDb(),
    jobIdsSchema.parse(jobIds),
    z.enum(JOB_STATUSES).parse(status),
  );
  refresh();
  return changed;
}

/** "Keep anyway" on a job hidden by the triage threshold. */
export async function keepJobAction(jobId: string): Promise<void> {
  await keepJob(await appDb(), jobIdSchema.parse(jobId));
  refresh();
}

/** "Keep anyway" on a posting the screen dropped: it becomes a job that stays visible. */
export async function keepPostingAction(postingId: string): Promise<void> {
  await keepPosting(await appDb(), jobIdSchema.parse(postingId));
  refresh();
}

/**
 * "Re-triage now" on /jobs: clears triage made against an older profile, then starts a
 * triage-only discovery run (no fetching) for every job waiting for triage, in one go: the
 * run's triage cap and spend cap grow to fit (up to `RETRIAGE_MAX_JOBS`). While another run is
 * going they wait for "Triage next batch" or the next scheduled run.
 */
export async function retriageNowAction(): Promise<DiscoveryActionState> {
  const db = await appDb();
  const cleared = await resetStaleTriage(db);
  const waiting = await countAwaitingTriage(db);
  const n = (v: number) => v.toLocaleString("en-US");
  if (waiting === 0) return { ok: true, message: "Nothing is waiting for triage." };
  const triageLimit = Math.min(waiting, RETRIAGE_MAX_JOBS);
  const rest =
    waiting > triageLimit
      ? ` The other ${n(waiting - triageLimit)} wait for "Triage next batch" on Discovery.`
      : "";
  const usd = triageLimit * 0.002;
  const cost = usd < 1 ? "under $1" : `about $${Math.ceil(usd)}`;
  const result = await startDiscoveryRun(
    { mode: "triage", triageLimit },
    `Re-triaging ${n(triageLimit)} jobs now (${cost}); results show up as they land.${rest}`,
  );
  if (result?.ok) return result;
  return {
    ok: false,
    message: `Cleared ${n(cleared)} old triage scores, but the run didn't start: ${result?.message} They'll be triaged on the next run.`,
  };
}

export type AssessJobState = { ok: boolean; message: string } | null;

/** "Assess fully" on a discovered job: one structured assessment on the agent (~30 s). */
export async function assessJobAction(jobId: string): Promise<AssessJobState> {
  const id = jobIdSchema.parse(jobId);
  const response = await agentFetch(`/jobs/${encodeURIComponent(id)}/assess`, {
    method: "POST",
  }).catch(() => null);
  refresh();
  if (!response) return { ok: false, message: "The agent server is not reachable." };
  const body = (await response.json().catch(() => ({}))) as { error?: string; version?: number };
  if (!response.ok)
    return { ok: false, message: body.error ?? `Assessment failed (${response.status}).` };
  return { ok: true, message: `Assessment v${body.version} saved.` };
}
