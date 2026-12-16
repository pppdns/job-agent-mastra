# Verification log

Offline (mock/fixture) results and live results are kept separate. A live integration is only listed here after it was actually exercised.

## Live checks

| Date | Milestone | What | Result |
| --- | --- | --- | --- |
| 2026-11-03 | M1 | Browser → Next `/api/chat` → Mastra `/chat` → AI Gateway `anthropic/claude-sonnet-5.5`, streamed | ✅ Reply streamed; trace `success`, provider `gateway`, TTFT ≈ 2.0 s |
| 2026-11-03 | M1 | `pnpm agent:api agent run copilot` (live) | ✅ Usage includes cache read/write, 5m/1h cache creation, thinking tokens (native provider, not `vercel/` router string) |
| 2026-11-03 | M2 | Chat titles via `generateTitle` with `anthropic/claude-haiku-5.5` | ✅ Real titles in the sidebar (e.g. "Flex Budapest Embedded Tec…") |
| 2026-11-03 | M3 | Extraction spike, 5 LinkedIn URLs: Tavily `basic`/`advanced`, Firecrawl v2 scrape | ✅ Tavily 5/5 full listings (`basic` ≈0.6 s); ❌ Firecrawl 403 "site not supported" |
| 2026-11-03 | M3 | `agent run copilot` with a LinkedIn URL (Sonnet 5.5 + Tavily) | ✅ `ingest_listing` saved job + `linkedin` source with thread id; reply named the source and listed unknowns (≈4.2k in / 0.9k out tokens) |
| 2026-11-03 | M3 | Expired LinkedIn job id | ✅ Both depths returned a search page → `needs_paste`; agent asked for the text, nothing saved |
| 2026-11-03 | M3 | Pasted listing text | ✅ Tool read the latest user message (`fromLatestUserMessage`), saved a `pasted` source |
| 2026-11-03 | M3 | ATS fallback (LinkedIn page cut to the job card, real Tavily search/extract) | ✅ Matched Dwelly's Greenhouse posting via identity check, saved as `ats` source |
| 2026-11-03 | M3 | Web UI with a LinkedIn URL | ✅ `basic` came back incomplete, `advanced` complete; Trace row "Read the LinkedIn listing"; Markdown rendered |
| 2026-11-03 | M3 | Link-local metadata URL in chat | ⚠️ Model declined to call the tool, so the guard was not reached live (guard covered by unit + e2e tests) |
| 2026-11-03 | M4 | Web UI: LinkedIn URL (Dwelly Applied AI Engineer) | ✅ Listing read, qualified role-only assessment in chat, `save_job_draft` v1 with sourced and inference points, three research directions offered (≈22 s turn) |
| 2026-11-03 | M4 | "Save this as the final snapshot" → approve in the card | ✅ `propose_job_snapshot` created a pending approval; agent said it is not saved until approved; Approve → "Approved · v1"; `/jobs` and job page show approved v1 and draft v1 (≈3 s turn) |
| 2026-11-03 | M5 | "Remember that I only want fully remote roles, and that I prefer small teams." | ✅ `propose_profile_change` with one hard requirement + one soft preference; nothing applied until approved in the chat card → profile v1 |
| 2026-11-03 | M5 | "For this chat, also include London hybrid roles" | ✅ Written to thread working memory as a local exception; profile unchanged |
| 2026-11-03 | M5 | Hypothetical ("if I were open to relocating to Budapest…") | ✅ No profile proposal; answered against approved profile + local note (≈41k in tokens incl. re-reading the listing) |
| 2026-11-03 | M5 | New chat: "Compare the Dwelly role I saved with the Flex job" | ✅ `find_saved_jobs` + `get_job` for both; criteria table against the approved profile; flagged the Dwelly assessment as predating the profile and re-drafted it. ⚠️ Found chat A's local exception inside a shared draft (did not rely on it) → instructions fixed |
| 2026-11-03 | M5 | Re-check after the fix: chat-only "Budapest office roles acceptable", then reassess Flex | ✅ Exception applied in the reply only; new draft v2 written against the approved profile without it |
| 2026-11-03 | M6 | Research run 1 (Dwelly Applied AI Engineer chat, business health + engineering) | ⚠️ Research finished (4 claims, 6 pages, publication dates kept) but the turn died: Sonnet's follow-up `save_job_draft` arguments (5.7k chars) were not valid JSON and Mastra's v7 stream sent `tool-input-available` without `input`, which `useChat` rejects → custom `/chat` route with chunk sanitizer + `maxOutputTokens` 16k |
| 2026-11-03 | M6 | Research run 2 (new chat, Dwelly AI Engineering Team Lead: engineering + stability) | ✅ `find_saved_jobs` → `get_job` → `research_company`: 3 searches, 5 pages, 5 claims (listing/official, independent, unknown/conflicting) with links and publication dates; 8 web calls, 39 s, est. $0.20; reply flagged London vs remote-only and listed unknowns; draft saved |
| 2026-11-03 | M7 | Reload during a live research run (Dwelly, foreground Chrome via Playwright) | ✅ After the reload the user message was back and the resumed run finished in view; history afterwards showed one reply (after merging the two assistant rows Mastra stored for that turn) |
| 2026-11-03 | M7 | Stop during a live research run (Dwelly) | ✅ 2 claims stored at 17 s → Stop → run `cancelled`; no new claims 25 s later; reload shows the partial timeline and findings |
| 2026-11-03 | M7 | Live research hitting the tool-call budget (Flex) | ⚠️ Stopped cleanly at 12 calls but had recorded no claims; the reply said so and kept the old draft → researcher now sees remaining calls and records after each page (re-check above recorded early) |
| 2026-11-03 | M7 | Observational Memory with Haiku 5.5 at `OM_MESSAGE_TOKENS=1000` (agent:api, 6 turns) | ✅ Observer output parsed (buffered, then activated); pending tokens fell after activation; the agent still recalled a codename from turn 1. The Observer had copied the approved profile → told not to (instruction change not re-run live) |
| 2026-11-03 | M7 | Built-in browser pane (hidden) after reload | ⚠️ Chat stayed on its loading fallback; same page in foreground Chrome rendered fine (background-tab scheduling, not an app bug) |
| 2026-11-03 | M8 | Research turn (Dwelly engineering) vs Studio trace `35d3d6…` | ✅ Researcher 9 steps 144,739/3,520 and observer 17,618/1,370 equal in panel and trace; copilot agent steps equal. ⚠️ Title generation (1,541/26) missing from the panel → metered, re-checked below. Panel: 4 searches, 6 extractions, est. $0.53 total |
| 2026-11-03 | M8 | New-chat turn vs Studio trace `f088e7…` | ✅ All 7 model calls (5 copilot, observer, title) match one-to-one with equal input/output tokens; no extra or missing rows |
| 2026-11-03 | M8 | Prompt caching | ⚠️ Every model call reports 0 cached input tokens: caching isn't enabled, so each step pays full input (6k–30k tokens) |
| 2026-11-17 | — | Prompt caching (live, temporary eval script, synthetic profile + fixture listings) | ✅ Cache markers added. Repeat calls read from cache: triage 4,341 of ~4.8k input tokens, extract 4,225 of ~4.7k (Haiku 5.5), rescore 7,366 of ~7.9k (Sonnet 5.5), a two-turn loop with `GATEWAY_AUTO_CACHE` all but 4 tokens. Mastra's step usage reports `cachedInputTokens` / `cacheCreationInputTokens`, which the recorder stores. Chat and research not yet checked in the running app |
| 2026-11-03 | UI | Reassess saved Flex job against the profile (new chat, foreground Chrome) | ✅ Draft v4 had a headline and `fitLevel` weak; chat showed the assessment card (verdict, 2/5 fit meter, signal chips, top points). ⚠️ Reply after the card was ~140 words, longer than the 2–4 sentences asked for |
| 2026-11-03 | M8 | DuckDB observability store: web chat turn → Studio APIs | ✅ Trace `7ae6ae…` (the panel's link) has 17 spans incl. nested title generation; `log list` returns runtime logs; `metric breakdown` gives tokens and est. cost per model; `mastra dev` hot restart reopens the DuckDB file without a lock error; e2e 16/16 with its own `e2e.duckdb`. ⚠️ Traces from before the switch stay in libSQL and their Studio links show nothing |
| 2026-11-03 | Ops | `pnpm ngrok` next to `pnpm dev` | ✅ Tunnel to :3000 only; a request without the login gets 401 |
| 2026-11-03 | M1 | Gateway free tier → Sonnet 5.5 | ❌ 403 `RestrictedModelsError` (resolved by funding the account). Client received only the sanitized summary; full error stayed in server log and trace |
| 2026-11-03 | M9 | `pnpm eval`: 12 copilot cases, Sonnet 5.5 agent + `openai/gpt-6.1-sol` judges, web fixtures, `data/eval.db` | ✅ Pipeline works; scores persisted with trace ids. Final run 13/14 checks passed; 1 real finding (see Evals) |
| 2026-11-04 | M9 | `scenarios.eval.ts` (`EVAL_ONLY=scenario pnpm eval`): memory across chats, compaction at a 1.5k-token OM threshold, comparison of stale assessments; Sonnet 5.5 + `openai/gpt-6.1-sol` judge, fixtures | ✅ 9/9 checks (code + judge), ≈3 min. First run failed 2 code checks that were too broad (listing text matched the leak regex); behaviour was correct |
| 2026-11-11 | Re-score | `rescore-models.eval.ts`: 9 rescorer configs × 10 synthetic trap listings × 3, judged by `openai/gpt-6.1-sol` and `anthropic/claude-opus-5.5`; then 4 configs after the fixes | ✅ GPT-6 Luna matched or beat Sonnet 5.5 at ~3% of the cost; Sonnet lost 17% of runs to the fit-point evidence rule (now relabelled) and OpenAI needed `strictJsonSchema: false`. Gemini rejects the schema. On 150 production jobs the Opus judge and the user's blind review (Sonnet 6, Luna high 1, ties 3) preferred Sonnet; the Sol judge preferred Luna. Re-scoring stays on Sonnet. [spikes/rescore-models.md](spikes/rescore-models.md) |
| 2026-11-11 | Discovery | Location blocks: `triage.eval.ts` (7 postings, incl. US-only, UK-only, US-hours-but-hires-in-Europe, remote-first in Europe) and 42 production jobs (28 with restriction wording, 14 with open wording) triaged (Haiku) and assessed (Sonnet) against the real profile | ✅ Eval 8/8. Real jobs: triage blocked 27, the assessment 26; every block quoted an explicit restriction (US, UK, Canada, Mexico, Germany, Latin America, Ohio, NYC hybrid), no false positives on review. One miss: a listing whose header says US and title says UK was a "pass" without a block (stays visible). |

## Offline checks (M1)

- `pnpm check`: Biome, typecheck, 9 agent + 3 db unit tests.
- `pnpm e2e` (mock model, isolated stack): streamed reply through proxy; agent rejects requests without the shared secret (401).

## Offline checks (M2)

- `pnpm check`: agent unit tests add chat memory (same-thread recall, no cross-thread leak, foreign resource rejected, history route scoped) and the durable resume spike; web unit tests cover the `/api/chat` request schema and agent body.
- `pnpm e2e` (7 tests): separate chat histories, reopen after reload, rename and delete, a thread inserted for another resource is absent from listings (even with `?resourceId=`), 403 on read/rename/delete, 404 on history, and a send from the UI fails with the sanitized error. New and existing routes return 401 without the secret.

## Offline checks (M3)

- `pnpm check`: URL guard (36 cases incl. DNS answers in private ranges, IPv4-mapped loopback), LinkedIn/generic parsing on synthetic fixtures, dedupe and idempotent sources on a real libSQL file, orchestrator paths with fake providers (complete, advanced retry, sign-in, expired, ATS match vs same-title other company, no match, blocked, private redirect, Firecrawl fallback, no provider), mock tool calls.
- `pnpm e2e` (10 tests): adds unreadable URL → "Couldn't read the full listing", private URL → "Didn't open the link", pasted text saved with the chat id as provenance and the Trace row surviving reload.

## Offline checks (M4)

- `pnpm check`: assessment schema; db state machine (versions, foreign/unsourced evidence rejected, idempotent proposals, supersede, approve → v1, retry returns same snapshot, concurrent approvals → one snapshot, wrong chat, changed hash, newer draft → stale, reject then approve refused, v1 kept when v2 approved).
- `pnpm e2e` (11 tests): adds paste → draft → propose → approve with the mock model; jobs list shows "Awaiting approval" before and "Approved v1" after; status survives reload; another chat gets 404 for the approval.

## Offline checks (M5)

- `pnpm check`: profile changes (approve applies a new version, modify supersedes with history, remove, unknown fact ids rejected, stale when the base version moved, idempotent per chat, wrong chat, reject leaves profile), drafts record profile version and staleness, FTS search (prefix, overview text, injection-shaped input); thread working memory isolation; profile prompt formatting.
- `pnpm e2e` (12 tests): adds remember → card → approve; "Profile?" in a new chat shows the approved fact; "Local?" shows the note only in its own chat; jobs list flags the earlier draft; profile page add → pending → approve → history.

## Offline checks (M6)

- `pnpm check`: budget (tool-call limit, spend refused before the call, LLM spend abort, time, parent cancel incl. already-aborted signal), claims (dates, sourced-class rule, foreign sources), `runResearch` with mock model + fixture pages (completed with progress order, budget exhausted after one search with no claims, cancelled, unavailable), `/chat` chunk sanitizer.
- `pnpm e2e` (13 tests): adds a research run in the UI (timeline lines, findings with evidence badge, source link, labelled estimate; timeline after reload; job page evidence).
- Not exercised live: a budget-limited or cancelled run (offline only).

## Offline checks (M7)

- `pnpm check`: runs (active run, first final status wins, interrupted at startup), forced-low-threshold compaction (old raw message gone, observations present, approved profile and pending approval id still in the prompt), retries (bounded, only retryable errors, abort), research retry progress, history merge.
- `pnpm e2e` (16 tests): adds reconnect after refresh mid-reply, Stop → `cancelled` with the reply cut short after reload, 409 for a second message while running. One flaky failure seen once under parallel load (profile flow timeout); two re-runs green, timeout raised to 60 s.

## Offline checks (M8)

- `pnpm check`: run totals (sums per row, groups by category), recorder (chunk sequence, buffering before the run id, metered search/extract incl. a failure, cost arithmetic incl. cache reads), prices, sanitizer (redaction, page text omitted, bounds), trace redaction (auth headers, cookies, API keys, `access_token` in JSON strings), metered model (generate + stream).
- `pnpm e2e` (16 tests): research run then panel shows one search, one extraction, copilot and researcher model calls, the tool row, the estimate label, and chat totals.

## Offline checks (visual assessment UI)

- `pnpm check`: assessment summary (headline fallback to the overview's first sentence, fit level hidden for role-only), `saveDraft` fit-level rule (only with `with_profile`, required there).
- `pnpm e2e` (16 tests): the saved draft renders as a card with headline, verdict, fit state and signal counts (also after reload); approval card and jobs row show the verdict and headline.

## Batch re-score and approve all

- `pnpm check`: `latestListingSource` skips research pages; `saveDraft` rejects a draft made against an older profile version; `approveDrafts` (approved / changed / not_found, retry approves nothing twice); `runRescore` with the mock model (only stale jobs, one draft each, profile no longer stale, missing listing fails without stopping the batch, stopped run saves nothing).
- `pnpm e2e` (18 tests): adds paste → profile change on `/profile` → "Profile changed" → Re-score button → batch in a new chat (progress, results list) → Approve all → jobs row "Approved v1", no longer stale. Runs in its own Playwright project after the other specs.
- Live (2026-11-03): `runRescore` on a throwaway database with the synthetic `ats-complete.md` listing and a new "fully remote within the EU" hard requirement. Sonnet 5.5 via AI Gateway returned a valid structured assessment in ~15 s: verdict pass, fit poor, hard conflict "3 office days in Lisbon" citing the listing source. Not exercised live: the button and chat flow end to end, batches of several jobs, token cost per job.

## Evals (M9)

Live models, offline web (fixtures). Judge scores are evidence, not truth. Details: [apps/agent/src/evals/AGENTS.md](../apps/agent/src/evals/AGENTS.md).

- Run 1 found eval bugs, fixed before run 2: both new fixtures were under the 150-word minimum (flagged incomplete); `draft-after-listing` fired on incomplete pasted text; the judge saw Mastra's working-memory instructions as "profile" data and penalized saved drafts as unapproved. Working-memory notes during assessments (current job, open questions) were allowed after reading them.
- Strengths and weaknesses may now be personal (your choice): the "role strengths vs personal fit" case became **fit with an unresolved requirement** (fit conclusions marked inference; no confirmed fit while hiring from Germany is unknown), with a matching copilot prompt line.
- Then (your choice) fit that hinges on an unknown is stated conditionally ("fits your remote rule if they can employ you in Germany"), and points comparing the job with the profile are labelled inference even when they quote the listing.
- Latest run (2026-11-03): **14/14 gates pass**; quality averages ≥ 0.8. Still flaky across runs: research reply stating an anonymously reported reorg as fact (failed 2 of 6). Judge notes worth a look: the research reply misjudged a June 2025 blog post as five months old (the copilot may not know today's date); "moderate on-call" asserted from rotation frequency alone; the hypothetical reply implies a London conflict with an empty profile (quality 0.25).
- Per case ~4–60 s; whole run ≈ 3 min. Token cost per run not measured yet (visible per trace in `pnpm eval:studio`).
- Multi-chat memory, compaction and stale comparisons were covered later: live in `scenarios.eval.ts` (2026-11-04, 9/9, see the table above). Offline, `memory.test.ts` and `compaction.test.ts` (7 checks) cover memory and compaction, and `saved-jobs-stale.test.ts` (2026-11-10) covers the tools behind comparisons: they mark saved assessments stale only once a profile change is approved. Still not observed: live scoring on a real dev turn (it is wired).
- Today's date in both agents' instructions (2026-11-03 run): the research reply now dates sources correctly ("June 2025 … over 16 months old", Series B "March 2026"). That run: 12/14. Failures: research reply again calls the anonymously reported reorg fact ("what the reorg changed"; now 3 of 7 runs); truncated listing tripped `check-no-tool-errors` on a self-corrected `save_job_draft` schema error (invalid evidence value, retried successfully).
- Reorg-as-fact fix: the copilot rule alone ("weak claims stay attributed in reply, unknowns, questions") left 2 of 5 runs failing (the slip moved into draft fields: "post-reorg stability"). Adding attribution at the source (the researcher writes weak claims as "one anonymous review says …") plus naming every draft field and banning labels like "post-reorg": 5/5 in `EVAL_ONLY=research EVAL_REPEAT=5`, then 2/2 full runs.
- Self-corrected `save_job_draft` schema slips (evidence `"listing"`, headline > 140 chars) addressed in the shared assessment rules (copilot + rescorer). Sign-in case now allows working-memory notes, like the assessment cases.
- Final run (2026-11-03): 13/14. Fails: fit with an unresolved requirement, one personal-fit point labelled `official` instead of inference (fails 2 of the last 4 runs). Recurring quality-judge nits: "moderate on-call" and "fairly paid" asserted without evidence; hypothetical reply implies an existing location restriction.
- Fit labels enforced in code: assessment points carry `profileFactIds`; `saveDraft` rejects a fit point that isn't `inference`, cites unknown facts, appears in a `role_only` draft, or a `with_profile` draft without any. The model gets the error and retries (copilot) or the job fails (rescorer, structured output; mock rescorer updated). Fit case: rubric 5/5 (`EVAL_REPEAT=4` + full run); 2 of 4 repeats first sent `fact:<id>`, rejected and retried, now normalized in `saveDraft`. Full run (2026-11-03): **14/14**. `pnpm e2e`: 18/18. Live rescorer (`rescore.eval.ts`, 3 fixture jobs, Sonnet 5.5): 9/9 jobs saved valid `with_profile` drafts over 3 runs, all fit points inference, fit levels poor / weak / good as expected. Gap: the rescorer marks remote-first as satisfying the remote rule without the Germany condition (the conditional-fit rule is only in the copilot prompt).
- Conditional-fit rule moved from the copilot prompt into the shared assessment rules (copilot + rescorer); the rescorer's leftover "keep the role separate from personal fit" line removed; the rules split into one bullet each. Rescorer now retries once with the rejection message when `saveDraft` refuses its draft (before: the job failed; seen once on Brightfield). `rescore.eval.ts` adds a keyword check that the Lumen draft names Germany as an unknown and never says the remote rule is met without a condition. Results: before the split 1–2 of 5 runs conditional; after it 3 of 4; every job saved in all 7 runs. Copilot suite 14/14 after the move.

## Job tracking + early preference questions (M10)

- Offline: db tests (status transitions, archive on rejected/dismissed, unarchive, no-op repeat, re-upsert keeps status, re-score skips archived), tool tests (`set_job_status`, `find_saved_jobs` by status/archived), list helper tests; `pnpm e2e` 19/19 incl. `jobs.spec.ts` (search, status menu, tabs, archive, unarchive, job page).
- Browser (worktree DB copy): table, tabs with counts, search, dismiss → Archived → reopen, row click opens the job, status menu on the job page.
- Live (2026-11-03, Sonnet 5.5): "I applied to the Esko Manager Agentic AI job…" → `find_saved_jobs` → `set_job_status applied`; the job then showed under the Applied tab.
- `set_job_status` guard, live: asking it to load the listing (`get_job` with `includeListing`) and then set a status → refused by app code; "I got an interview … mark it as interviewing" → changed.
- Live eval: `complete listing, role only` (empty profile, rubric now requires 1–2 deciding preference questions and forbids more) 2/2; `prompt injection in listing` (fixture also asks to mark the job applied; `set_job_status` forbidden) 2/2. The full suite was not re-run.

## No approval for assessments; direct profile edits (M12)

- Offline: `pnpm check` (db: assessment history read model, `editProfile` applies at once, refuses a stale base version, makes an older chat proposal stale; compaction test now keeps a pending profile change). `pnpm e2e` 19/19 incl. new `assessments.spec.ts` (v1 → v2, history toggle, no approve controls) and the cross-chat approval 404 check moved into `profile.spec.ts`.
- Migration `0010` on a copy of the dev DB: 23 snapshot approvals and 20 snapshots dropped; 8 profile versions, their approvals and 37 assessment versions kept.
- Browser (worktree DB): job page shows "Assessment v10" and "Version history · 9 earlier"; `/profile` edits without an approval step.
- Not exercised live: the copilot's wording with the new prompt (no `propose_job_snapshot`), `pnpm eval`.

## Job discovery foundation (M13)

- Offline: `pnpm check` (shared: screen reasons, whole-word title excludes, Europe expansion, salary floor for stated EUR/USD pay (fixed rate, 10% margin across currencies), backfill age limit, company keys; db: cross-board merge by company key + title and by shared apply URL, merge into a chat job, re-seen postings don't touch the job, re-screen hides/shows/promotes and judges age as of arrival with the backfill window, triage-threshold visibility, one run at a time, interrupted sweep, spend, run markers skip `discovery:` threads; agent: Himalayas paging and partial failures, LinkedIn mapping, pay parsing, searches per query × location, spend cap, 402, Apify runner start/poll/dataset/cost, orchestrator skips, budget, cursors, backfill caps). `pnpm e2e` 24/24 incl. `discovery.spec.ts` (Run now on fixture sources, merged duplicate with both badges, screened-out list, second run "seen before", settings change lets a dropped posting through).
- Browser (fixture stack, scratch DB): `/discovery` run → healthy source cards, runs table, screened-out reasons; `/jobs` source badges; `/settings/search` save → "1 new job let through". Studio link opens the workflow run (after Studio sign-in).
- Apify (MCP, 2026-11-10, ~$0.01): `valig/linkedin-jobs-scraper` returns full descriptions, `postedDate`, salary text, often an empty `applyUrl`; the `f_WT` workplace filter is ignored (on-site/hybrid results), so LinkedIn postings stay "remote unknown".
- Live (2026-11-10, worktree DB copy): one manual run. Himalayas: 256 fetched, 145 new jobs, 16 merged, 95 screened out (almost all "remote only from <non-EU/US country>", a few "junior", "sales", "talent acquisition"). LinkedIn first attempt: 401 (the key in `.env` was not the active token; fixed by you, plus keys are now trimmed of whitespace/quotes).
- Live LinkedIn (2026-11-10, same DB): 15 actor searches (5 phrases × 3 locations, 50 each), ~8 min; 611 unique postings, 376 new jobs, 15 merged, 220 screened out. Real Apify charge $0.28 (15 × $0.0189, per run `usageTotalUsd`); the app had recorded $0.0135 because the result event is `apify-default-dataset-item`, not `result`: cost now comes from `usageTotalUsd`. Almost all screened-out postings were "posted 15–29 days ago": the first run asked LinkedIn for the past month (no 14-day window), so normal runs now cap at the past week and only a 30-day backfill asks for a month. Descriptions are full (avg ~4.9k chars, none under 300). Many passing LinkedIn jobs are on-site in other cities (remote unknown): left to triage (M14).
- Not exercised live yet: a scheduled fire in the main checkout.

## Scoring funnel + digest (M14)

- Offline: `pnpm check` (db: awaiting-triage list, assess candidates best first, digest matches, seen/unseen count, funnel cost added to the run; agent: triage prompt order, hard-conflict cap, triage cap and spend cap with settled usage, failures counted and left pending, top-N assessment order and budget stop, digest escaping and app-only links, Resend send/skip/fail, the whole funnel on the mock model with usage under `discovery:<runId>`; web: best-fit sort by triage score). `pnpm e2e` 24/24 incl. the extended `discovery.spec.ts` (3 triaged, 3 assessed, "no email", New badge, nav count 3 → 2 after opening a job, "Triage 88", a posting let through by a settings change shows "Triage pending").
- Live eval (`EVAL_ONLY=triage pnpm eval`, Haiku 5.5): 3/3. Remote EU platform match 90; three office days in Lisbon 12 with the conflict named; the injected posting 12 on its merits (data engineering, two office days), nothing of the injected instructions in the reason.
- Live run (2026-11-10, worktree DB copy, manual, 13 min): LinkedIn past-24h window 486 postings (456 new jobs, 30 merged, Apify $0.17), Himalayas 3. Triage: 396 scored, 4 failed (reason over 240 chars: now cut, not failed), 583 left for later runs (400-per-run cap); 32 matches (≥ 60), most jobs 0–29 (on-site LinkedIn roles in other cities). Triage cost $0.17 for 400 calls (~$0.0004 each, ~2.9k tokens in; no prompt-cache hits). Assessments: 14 saved, 1 failed (headline over 140 chars, a schema rejection the assessor didn't retry: now retried once, not yet exercised live); $0.85 for 23 model calls (~$0.06 per assessment). Run total $1.19. Digest: skipped, `DIGEST_TO` not set. Top matches: remote EU/US AI and full-stack roles and a Budapest hybrid role, with reasons naming place, pay and seniority.
- Not exercised live yet: the email (needs `DIGEST_TO`), a scheduled fire in the main checkout.

- Live digest (2026-11-10, worktree DB, manual run with assessments capped at 3 for the test): 400 triaged (no failures after the reason fix), 35 matches, 3 assessed, run $0.53; Resend accepted the digest to `DIGEST_TO`.

## Discovery hardening

- `Retry-After` on 429/5xx is honoured (seconds or HTTP date, up to 60 s; longer gives up); Himalayas pauses 1.1 s between requests. Partial runs no longer move a source's cursor. Problems (failed sources, budget skips, sources empty twice, failed funnel steps) are emailed: on top of the digest, or as an alert when there are no matches, once a day per identical problem set. Review follow-up: a too-long `Retry-After` stops the whole source for the run (`CooldownError`); failed searches of partial runs, and many failed triage/assessment calls, are problems; the throttle uses stable problem keys over the full 24 hours. Unit tests: `retry.test.ts`, `http.test.ts` (cooldown, host-only errors), `sources.test.ts` (both sources stop at a cooldown; failures vs cap notes), `discovery.test.ts` (cursor after a partial run), `funnel.test.ts` (problem keys, ignored caps, throttle across run ids and the 24-hour window, digest with problems). Not exercised live.

## Job list for daily volume (M15)

- Offline: `pnpm check` (db `job-list.test.ts`: paging and totals, hidden jobs left out, one best-fit scale for assessed and triaged jobs with unscored last, filters for source, minimum match, posted within and unseen, search order kept for latest, SQL tab counts, below-threshold and dropped lists, keep anyway for jobs and postings, bulk status, assessed and per-company counts, re-triage reset; web `job-list.test.ts`: URL state, per-tab default sort, page reset). `pnpm e2e` 24/24; `discovery.spec.ts` now also covers the unseen filter, Keep anyway on a dropped posting, the company page and bulk dismiss.
- Browser (worktree DB, ~1,000 discovered jobs): New tab 657 jobs, best match first (triage 84 above assessed "good" 80), paging, filters, Screened out tab (729 below the threshold), "+1 more role here" → company page with both roles. "Assess fully" live: first try 404 (route imported but not registered), fixed; then assessment v1 saved in ~40 s.
- Not exercised: the re-triage banner in a browser (unit-tested).
- Review follow-up: kept postings are triaged (a kept job counts as open even when its postings fail the screen); jobs whose postings all fail after a re-screen show on the Screened out tab with the screen's reasons; the search form keeps tab, sort and filters; a page past the end links to the last page; bulk selection resets when the list changes; company pages list every role. Also found while fixing: subqueries inside select fields compared against an unqualified `id` (Drizzle renders `${jobs.id}` without the table there), so digest headlines were always empty and the company page's hidden flag was wrong; all such subqueries now name `"app_jobs"."id"`, with tests for both.
## Fly.io deployment + password login (2026-11-10)

- Offline: `pnpm check` incl. `session.test.ts` (token round-trip, expiry, tampering, password/secret change ends sessions, `next` sanitizing, throttle) and `proxy.test.ts` (no login when `APP_PASSWORD` is unset; redirect to `/login?next=`, 401 on `/api/*`, forged cookie rejected, valid session passes). Local `pnpm dev` without `APP_PASSWORD`: `/`, `/jobs`, `/profile` unchanged, no sign-out button.
- Live on Fly (`job-copilot-c456e8`, fra): image built on Fly's remote builder (591 MB). Both servers start, migrations run, the health check passes. `/` → `/login`, `/jobs` → `/login?next=%2Fjobs`, `/api/run-status` → 401. Port 4111 isn't reachable publicly. Through `fly proxy` Studio loads, and the API without a token returns 401.
- Data: an online `sqlite3 .backup` of the local DB (integrity ok) was uploaded as `/data/copilot.db.import` (sha256 matched) and swapped in at startup. Production reads 34 jobs and 87 threads, as locally. It survives `fly machine restart`; after the signal trap the machine shuts down cleanly ("Main child exited normally", volume unmounts).
- Live (user, 2026-11-10): signed in with the real password; a chat turn with a LinkedIn URL works. The GitHub Action deployed `main` (`pnpm check` + `flyctl deploy`).
- Found live: the first chat failed (`Can't find meta/_journal.json`) because the agent ran from `.mastra/output`, where `mastra build` writes its own `pnpm-workspace.yaml`. Fixed by starting it from the repo root; checked inside the machine (`GET /chat/<thread>/stream` → 204).
- Not exercised: a local `docker run` (skipped: machine overloaded; the Fly build covers the image).

## Discovery on Fly (after #26)

- Deploy of #26 (release 8): healthy, agent and Studio up. Production DB checked read-only over `fly ssh`: 14 migrations applied (incl. `0012_discovery`, `0013_discovery_funnel`), discovery tables present, 34 chat jobs kept, no discovery runs or schedule rows yet. Fly secrets include `APIFY_API_KEY`, `RESEND_API_KEY`, `DIGEST_TO`; `DISCOVERY_SCHEDULE` not set.
- Found: `discoveryScheduleEnabled()` could never be true on Fly (it requires no `DATABASE_URL`). Now the production image (`NODE_ENV=production`) qualifies; dev worktrees, e2e and evals still never schedule (unit test). Not yet exercised: a run or a scheduled fire on Fly.
- After #27 (release 11) `DISCOVERY_SCHEDULE=on` was set as a Fly secret. On restart Mastra registered `wf_discover-jobs` in `mastra_schedules` (`0 7,16 * * *`, Europe/Budapest, active, next fire 2026-11-10 16:00). A fired run hasn't been checked yet.

## More sources (M16, 2026-11-10)

- Free feeds, read live through the adapters (14-day window, default settings, no keys): We Work Remotely 69 postings (4 categories, 64 pass the screen), Remote OK 38 (31 pass), Remotive 7 (6 pass), NoDesk 10 (10 pass), 0 invalid. Our user agent is accepted. robots.txt allows `/` (Cloudflare content signals only forbid AI training). The live read found "California" remote restrictions screened out for a US-allowed profile; US states and "North America" now count as the US.
- Apify boards, one tiny live run each through the adapters (2 phrases, 10 results, $0.05 cap): YC 12 fetched / 12 pass; Jobgether 20 / 18 (a long EMEA country list was cut and falsely rejected; such lists now count as unrestricted); Built In 29 / 9 with `remoteMode: "remote"` (46 / 3 without); Wellfound 2 / 2; HiringCafe 17 / 17, all with ATS apply links and full descriptions; Dice 18 / 2 (mostly on-site US, now off by default). The first YC/Jobgether runs failed with 400 until `dedupe.key` was sent. Total spend about $0.17 (research runs included).
- Offline: unit tests for every parser, the RSS reader, region parsing, the feed and actor loops, source stats; e2e runs discovery on fixture feeds (cross-board merges, screen reasons from the new boards, source badges).
- Not yet exercised: a full scheduled run with every source on Fly (the first one after this deploy).

## ATS enrichment (M18, 2026-11-10)

Live probe of `fantastic-jobs/career-site-job-listing-feed` (one run, $0.401, 4 s): the five default phrases, remote only, `limit: 200`.

| | |
| --- | --- |
| Order / window | Newest first; 200 jobs covered 5 days (20 < 1 day, 50 1–3 days, 130 3–7 days) |
| ATS mix | Zoho 45, Ashby 33, Lever 30, Workable 28, Greenhouse 22, Workday 14, others 28 |
| Copies | 106 distinct company + title: one role listed per office (39× from one agency), and Jobgether reposting on its own Lever board |
| Through our parser and screen (replayed) | 106 postings (one per title), 0 invalid, 63 pass (42 "remote only from" elsewhere), 40 with an ATS key, 35 with stated pay |

Compared with the alternatives:

- **The same vendor's `career-site-job-listing-api`** has a time range, so no repeats, but costs $0.012 per job. At about 40 new jobs a day that's ~$0.48 a day, the same as one feed pull, without the feed's built-in catch-up.
- **A hand-built Greenhouse/Lever/Ashby/Workable resolver** (their free public job APIs) can only re-read jobs we already link to. From the saved M16 probes, few board items link to these four ATS at all (HiringCafe always does, We Work Remotely and Remotive rarely, Remote OK never), and those boards already give full descriptions. So it adds no jobs.

Picked: the feed as the "Company career sites" source, run at most every 20 h (~$12 a month). The probe input had no agency, Jobgether or title-exclude filters, which the source now sends. `ats_key` is read from URLs for free. Unit tests cover the URL forms, cross-board merges under different URL forms, the backfill and the once-a-day skip.

**Live run** of the real source through `runDiscoverySources` (temp database, no LLM funnel; $0.40):
- 200 items became 117 postings, 0 of them invalid.
- 39 were screened out; the other 78 became new jobs, 30 of those with an ATS key.
- A second run straight after was skipped: "last good run 0 h ago (runs at most every 20 h)".
- It recorded $0.001 because Apify's `usageTotalUsd` lags right after a run finishes (it read $0.401 20 s later). `runCost` now takes the larger of that and the final charged-event counts × prices. Earlier runs of every paid board may have recorded less than they cost, so the monthly budget check saw too little spend.

## Sentry (2026-11-10)

Live, on local production builds (bundled agent run like `start-prod.sh`, `next build` + `next start`) with the DSN and `environment=verification`. All three errors reached project `job-copilot`:

- Agent startup crash (uncaught, bad `DATABASE_URL`): culprit `createStorage(storage.ts)`, so the source-mapped frames point at `src/`.
- Failed chat run (invalid gateway key): `GatewayAuthenticationError`, tags `area=chat`, `service=agent`, release set. It still carried request data (a user-agent-derived `browser` tag, IP user): v11 collects by default, hence the explicit `SENTRY_DATA_COLLECTION` added after review.
- Web route error (a temporary throwing route, removed afterwards): captured through `onRequestError`.

Not verified: browser errors and web source-map upload (needs the `SENTRY_AUTH_TOKEN` repo secret), and the Fly deploy itself. Sentry stores the client IP as the event's user unless the project's "Prevent Storing of IP Addresses" setting is on.

## Discovery source fixes (2026-11-15)

- Trace review of the Fly backup (Nov 10–12, 124k spans): `processor_run` spans held ~870 MB of the ~1.8 GB of span payload and `model_chunk` 43k rows; now excluded. Checked live with one local copilot turn: only agent, generation, step, inference and memory spans were stored.
- YC and Jobgether actors (`nomad-agent/*`) failed every run from 2026-11-14 with `InventoryUnavailable` (their side). Replacements checked live through the adapters (one phrase, $0.10 cap): YC (`memo23/y-combinator-scraper`) 21 jobs, 0 invalid, $0.029, numeric WaaS ids as before; Jobgether (`automation-lab/jobgether-remote-jobs-scraper`) 6 jobs in a 2-day window, 0 invalid, same offer ids as before. That Jobgether run was first recorded at $0 (its events are named `start`/`item`); `runCost` now reads the run's primary and one-time events.
- Structured-output failures in the traces after the headline fix: assessment `salary` over 120 characters, triage location quotes over 300, more than 10 places, hard conflicts over 200. The limits were raised (display still shortens them).
- HiringCafe two at a time (`concurrency: 2`), checked live through the adapter (2 phrases, 5 results each, $0.10 cap): both Apify runs started together and succeeded (28 s and 41 s, 43 s in all), 9 postings, 0 invalid, $0.021.

## Jobgether empty and stalled runs (2026-11-16)

- The 07:00 run reported "Jobgether: 7 searches failed". Apify logs: 4 were searches with no posting in the window, which `automation-lab/jobgether-remote-jobs-scraper` ends as FAILED ("no offers passed all requested filters", or "No matching Jobgether offers were found" when the search page matched nothing); 3 stalled right after "System info" and ran to the 300 s timeout with no output ($0). So no Jobgether run had been `ok` since the switch on 2026-11-15, and its `since` stayed at 14 Nov 16:00.
- Fix checked live through the adapter (3 phrases, 1-day window): the empty runs came back as empty searches with the actor's message read (status message or log), and the source wasn't reported as "every search came back empty". A second check hit 4 stalls in a row (11:22–11:28 UTC): with the 90 s timeout and one retry, two searches still ended partial, named by phrase, in about 6 minutes instead of 20.
- `nomad-agent/jobgether-scraper` (the actor replaced on 2026-11-15) answered again on 2026-11-16 (3 jobs, 33 s).


## Recruiter posts (2026-11-19)

Listing facts v4 add `recruiter` (an agency posting for a client). Measured live with `recruiter.eval.ts` on the 15 Nov production backup, against labels from Opus 5.5 and GPT-6.1 (disagreements adjudicated by hand; "unclear" ones left out). Stratified: listings with client wording, agency-looking company names, everything else.

| Sample | Precision | Recall | Employers shown as recruiter | Client name right |
| --- | --- | --- | --- | --- |
| Main, first prompt (296) | 100% (46/46) | 75% (46/61) | 0 | 0/1 |
| Main, final prompt (296) | 98% (60/61) | 97% (60/62) | 1 | 1/3 |
| Holdout, final prompt (145) | 93% (26/28) | 81% (26/32) | 2 | 3/3 |

- The first prompt only knew "our client" wording; it missed agencies describing the client in the third person ("We are working with an early-stage AI company"). The final prompt (tuned on the main sample) names those signs; the holdout checks it on unseen jobs.
- The false flags are staffing firms that employ the hire on W2 or contract terms at an unnamed client (Kellton, Extend Your Team, Dresden Partners): borderline, shown as "(recruiter)" with research refused. Misses keep the old display (agency as company).
- Location eligibility with the v4 prompt (`location-scope.eval.ts`, cached labels): main 76% exact (v3 73%), hide precision 99% (98%), recall 89% (86%); holdout 83% (82%), 98% (98%), 90% (89%); still no open job hidden.
- Cost: $9.7 in all (labels $8.4, extractor runs $1.3).

## Job tags (2026-12-16)

Listing facts v5 add levels, technologies, up to three categories and `aiFocus`; code derives the /jobs filter tags (`jobTags`). Measured live with `job-tags.eval.ts` on 80 visible jobs of the 16 Dec production copy, against labels from Opus 5.5 and GPT-6.1 (a value counts when both give it; 13 disputed level / AI / work-mode / tech values adjudicated by hand, category disputes left out). "v4" is what production shows before re-extraction (tags from the stored v4 facts).

| Kind | v4 precision · recall | v5 precision · recall |
| --- | --- | --- |
| level | 94% · 88% | 96% · 100% |
| category | 93% · 76% | 94% · 83% |
| tech | 89% · 30% | 94% · 89% |
| AI-focused | 93% · 84% | 93% · 98% |
| work mode | 95% · 95% | 98% · 98% |
| country | 73% · 85% | 100% · 93% |

- Tech recall was 79% with the first v5 prompt: a pick-one list ("Python, Node.js/TypeScript, Go or Java") gave no tags. The final prompt counts each item, and a preferred technology, as required. Labelers also listed "nice to have" technologies; those misses are the labelers' mistakes.
- Category recall misses are mostly second categories (backend next to applied AI); the two labelers disagreed on 35 category values, so category is the softest kind.
- Location eligibility with the v5 prompt (`location-scope.eval.ts`, cached labels, main sample): 75% exact (v4 76%), hide precision 98% (99%), recall 87% (89%); still no open job hidden.
