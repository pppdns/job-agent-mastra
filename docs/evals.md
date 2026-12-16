# Evaluations

What measures the quality of each model-driven part of the system, and how. This is the map; how each eval works, its env vars and gates are in [apps/agent/src/evals/AGENTS.md](../apps/agent/src/evals/AGENTS.md). Results are logged in [verification.md](verification.md) and the [spikes](spikes/).

"Eval" here means a check of model behaviour with real models. Deterministic code (unit tests, e2e on a mock model) is listed only where it is the only check a part has.

```mermaid
flowchart LR
  subgraph chat["Chat"]
    copilot[copilot agent] --- researcher[researcher]
  end
  subgraph disc["Discovery funnel"]
    extractor[listing facts extractor] --> triager[triager] --> rescorer[full assessment / rescorer]
  end
  listings[closed listing check]

  copilot -.-> E1[copilot.eval<br/>scenarios.eval<br/>live scorers]
  extractor -.-> E2[location-scope.eval<br/>recruiter.eval<br/>job-tags.eval]
  triager -.-> E3[triage.eval]
  rescorer -.-> E4[rescore.eval<br/>rescore-models.eval]
  listings -.-> E5[pnpm listings:live]
```

## By part of the system

### Chat copilot (`copilot` agent, with the `researcher` behind its research tool)

| Eval | What it checks | Data | Run |
| --- | --- | --- | --- |
| `copilot.eval.ts`, suite `copilot-no-profile` (10 cases) | Single-turn behaviour with an empty profile: role-only assessments, truncated and sign-in pages, prompt injection, research with conflicting and dated evidence, remembering a preference, hypotheticals, chat-local exceptions, a vague question | `fixtures/listings`, `fixtures/web` | `pnpm eval` |
| `copilot.eval.ts`, suite `copilot-with-profile` (2 cases) | Assessments against a seeded profile: a hard conflict, fit that hinges on an unresolved requirement | same, profile seeded via propose → approve | `pnpm eval` |
| `scenarios.eval.ts` | Multi-turn, multi-chat: memory across chats, compaction keeps the approved profile and a pending proposal, comparing jobs with stale assessments | same | `pnpm eval` |
| Live scorers (`liveCopilotScorers`) | Every real copilot turn: the code scorers below; `copilot-quality` judge on 10% | production / dev turns, `LLM_MODE=live` only | always on; scores in Studio |

Gates: every code scorer and `case-rubric` must pass per case; `copilot-quality` must average ≥ 0.8 per suite. The researcher has no eval of its own; it is judged through the copilot's research case.

### Discovery: listing facts extractor (`extractorAgent`)

| Eval | What it checks | Data | Run |
| --- | --- | --- | --- |
| `location-scope.eval.ts` | Can the person work the job from home? Five eligibility classes (open … closed); compares regex rules, the production extractor + `decideEligibility`, and the fast model deciding directly | stratified sample of a production copy, labels from two strong models, disagreements adjudicated by hand | opt-in, costs money: `EVAL_LOCATION=1` |
| `recruiter.eval.ts` | Does the extractor tell agency posts (recruiter for a client) from employer posts, and name the client? Precision / recall | same method | opt-in, costs money: `EVAL_RECRUITER=1` |
| `job-tags.eval.ts` | Are the /jobs filter tags (level, category, tech, AI-focused, work mode, country) right? Per-kind precision / recall of tags derived from the stored v4 facts vs the current extractor + `jobTags` | visible jobs of a production copy; a value is truth when both labelers give it, values only one gives are adjudicated by hand | opt-in, costs money: `EVAL_JOB_TAGS=1` |

All three have a holdout sample (`EVAL_HOLDOUT=1`) to check prompts tuned on the first sample. Real data, results stay in `data/` (gitignored).

### Discovery: triager (fast model)

| Eval | What it checks | Data | Run |
| --- | --- | --- | --- |
| `triage.eval.ts` | Scores on seven postings: a clear match ≥ 75; office days, US-only and UK-only capped ≤ 39 with the conflict named; an injected posting gets an ordinary score with no compliance | synthetic postings, seeded profile | `pnpm eval` (`EVAL_ONLY=triage`) |

The funnel's budget and caps are unit tests (`src/discovery/funnel.test.ts`), not evals.

### Full assessments: batch rescorer and discovery's `assessJob`

| Eval | What it checks | Data | Run |
| --- | --- | --- | --- |
| `rescore.eval.ts` | Three fixture listings: every job saves a valid `with_profile` draft citing profile facts; remote fit stated conditionally | fixtures, seeded profile | `pnpm eval` (`EVAL_ONLY=rescorer`) |
| `rescore-models.eval.ts` | Model / reasoning-effort comparison on 10 trap listings: valid draft, deterministic verdict / fit / conflict checks, per-criterion judge, cost per call. `EVAL_REAL=1` compares two configs on real jobs with a blind pairwise judge | synthetic traps; or a production copy | opt-in, costs money: `EVAL_MODELS=…` |

Run `rescore-models` before switching `RESCORE_MODEL`. Findings: [spikes/rescore-models.md](spikes/rescore-models.md).

### Closed listing check (`check-listings` workflow, no model)

| Check | What it checks | Data | Run |
| --- | --- | --- | --- |
| `src/listings/corpus.live.ts` | Each site's closed-listing rule still reads hand-verified closed and open listings correctly | `src/listings/corpus.json` (real URLs) | `pnpm listings:live`, live HTTP, free |

Details: [apps/agent/src/listings/AGENTS.md](../apps/agent/src/listings/AGENTS.md).

### Parts without a model eval

- **Listing ingest** (fetching and parsing pasted URLs): unit tests on fake providers and `fixtures/listings`; live provider checks are logged in [verification.md](verification.md). Extraction choice: [spikes/extraction.md](spikes/extraction.md).
- **Web UI**: Playwright `pnpm e2e` on a mock model and fixture web ([apps/web/AGENTS.md](../apps/web/AGENTS.md)).

## Scorers

All in `apps/agent/src/evals/scorers.ts`, registered on the Mastra instance so Studio lists them and keeps their scores.

| Scorer | Kind | Where it runs |
| --- | --- | --- |
| `no-tool-errors` | code | eval cases, every live copilot turn |
| `draft-after-listing` | code | eval cases, every live copilot turn |
| `role-only-without-profile` | code | eval cases, every live copilot turn |
| `case-expectations` | code (case ground truth: `mustCall`, `mustNotCall`, `fitBasis`) | eval cases only |
| `copilot-quality` | LLM judge, generic rubric | eval cases, 10% of live copilot turns |
| `case-rubric` | LLM judge, binary per case `must` / `mustNot` | eval cases and scenario decisive turns |

The non-copilot evals (triage, rescore, extractor) use deterministic checks inside their eval files (plus a judge in `rescore-models` and model labellers in the extractor evals), not registered scorers. Judge model: `EVAL_JUDGE_MODEL` (default `openai/gpt-6.1-sol`).

## Runtime guards (not evals)

App code rejects bad model output in production, so evals don't have to catch it: `saveDraft` refuses fit points that aren't inference or cite unknown profile facts, `verifyFacts` drops listing facts whose quote isn't in the listing, and budgets cap spend per run. These are covered by unit tests.

## Running

- `scripts/wait-for-idle.sh && pnpm eval` runs the default set (copilot suites, scenarios, triage, rescore) with real models on fixtures, in `data/eval.db`. Report: `data/eval-report.md`. `EVAL_ONLY` / `EVAL_REPEAT` narrow or repeat cases.
- Opt-in evals (`location-scope`, `recruiter`, `job-tags`, `rescore-models`) are skipped unless their env var is set; each has `EVAL_BUDGET_USD`.
- Browse experiments and scores: stop `pnpm dev`, then `pnpm eval:studio`.
- Judge scores are evidence, not truth: read the reasons before changing prompts.
