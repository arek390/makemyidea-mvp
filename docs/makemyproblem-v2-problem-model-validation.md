# MakeMyProblem V2 — Problem Model, readiness and API cost validation

Date: 2026-09-27. Scope: canonical `makemyproblem_v2` only.

## Outcome and limits

Implemented a persisted ProblemInsight layer, semantic facilitation policy, explicit per-call decision diagnostics, readiness UX, model-configurable semantic evaluation and per-call API cost accounting. No global persisted facilitation phase, numerical confidence/readiness score, keyword/domain heuristics, extra synthesis call, automatic model routing or Action Plan generator.

Automated checks validate contracts, provenance, lifecycle, accounting and rendering. They do **not** establish that Astra or Sol now facilitates well. Both live attempts failed before a provider response with `ENOTFOUND api.openai.com`; semantic A/B quality, actual usage/cost and inference latency remain unmeasured. See `docs/debug/problem-v2-model-ab-2026-09-27.json`.

## 1. Files changed

Existing files changed in this task (some were already untracked/modified before this task):

- `src/lib/server/makemyproblem-v2/problemV2Facilitator.js`: policy, strict output, insight admission, diagnostic decision, context deduplication.
- `src/lib/server/makemyproblem-v2/problemV2ActionPlanInputs.js`: new collection status, consistency checks; old simple-problem status retained for historical replay.
- `src/lib/server/makemyproblem-v2/problemV2Questions.js`: optional insight test links without changing stable IDs/retain/retire.
- `src/lib/server/makemyproblem-v2/problemV2Session.js`: schema version 4, migration/read validation, insight and usage persistence.
- `src/lib/server/makemyproblem-v2/problemV2Flow.js`: insight application, per-call usage recording, readiness reassessment, explicit plan handoff action.
- `src/lib/server/makemyproblem-v2/problemV2Llm.js`: raw usage, actual/requested model, per-call price metadata.
- `src/lib/server/openaiClient.js`: Sol/Luna completion-budget compatibility; V2-only response model/usage/service-tier diagnostics, including empty responses.
- `llm/llmRouter.mjs`: one additive `usage` property in the existing raw-response callback. No routing, fallback or legacy semantic change.
- `src/makemyproblem-v2/types.ts`, `ProblemV2Page.tsx`, `ProblemV2Diagnostics.tsx`: types, readiness actions, usage display, insight/decision diagnostics.
- `scripts/eval-problem-v2-semantics.mjs`: same-fixture multi-model runs, scripted normal-pipeline followups, usage/cost/latency, human semantic rubric.
- `tests/fixtures/problemV2ActionPlanSemantics.mjs`: readiness expectation updated.
- `tests/unit/problemV2ActionPlanInputs.test.ts`, `problemV2ExplorationClarification.test.ts`, `problemV2Phase11.test.ts`, `problemV2Provider.test.ts`: update intentional schema/policy/pricing expectations while retaining previous behavior assertions.

New files:

- `src/lib/server/makemyproblem-v2/problemV2Insights.js`
- `src/lib/server/makemyproblem-v2/problemV2Model.js`
- `src/lib/server/makemyproblem-v2/problemV2PlanHandoff.js`
- `src/lib/server/makemyproblem-v2/problemV2Pricing.js`
- `src/lib/server/makemyproblem-v2/problemV2Usage.js`
- `src/makemyproblem-v2/ProblemV2Readiness.tsx`
- `src/makemyproblem-v2/ProblemV2Usage.tsx`
- `tests/fixtures/problemV2ProblemModel.mjs`
- `tests/unit/problemV2ProblemModel.test.ts`
- `tests/unit/problemV2Usage.test.ts`
- `tests/unit/problemV2DiagnosticsRendering.test.ts`
- this report and `docs/debug/problem-v2-model-ab-2026-09-27.json`.

Pre-existing changes to `server.mjs` and `src/App.tsx` were not edited. Interpreter, exact evidence engine, legacy Engine 2 and TRIZ files were not edited.

## 2. Runtime flow

```text
user message (including additional information after readiness)
  -> suspend prior readiness
  -> original interpreter / interpretation-card flow
  -> facilitator (one existing call, selected by existing env)
  -> evidence corrections / inconsistencies / contradictions
  -> ProblemInsight admission against resulting evidence state
  -> original direction / importance / input admission
  -> question panel retain/retire/new tests (resolve insight IDs)
  -> collection consistency checks and model-assigned readiness
  -> persist session v4 + per-call accounting
  -> frontend questions / insight diagnostics / readiness offer

explicit Prepare plan -> validated data handoff; no generator or LLM call
```

## 3. Final ProblemInsight schema

```ts
type ProblemInsight = {
  id: string;
  type: 'observation' | 'constraint' | 'hypothesis';
  statement: string;
  evidence: SourceRef[];
  status: 'active' | 'supported' | 'weakened' | 'retired';
  createdAt: string;
};
```

No additional persisted insight fields. Backend assigns ID and creation time. Updating the same insight preserves them and permits a revised statement, evidence and status; type changes require a distinct insight. Exact replay is deduplicated; semantic identity remains the facilitator's decision. Omitted records are retained.

All evidence must resolve to exact, unique original user quotations. Hypothesis statements are model inference and need not be literal quotes. The backend does not validate a hypothesis's physical truth or infer status from text. `supported` is evidence support, never proof.

Active/supported proposals require eligible evidence. Weakening/retirement can retain historical references. Derived `evidenceCurrent` and per-reference eligibility remain separate from the persisted semantic status; later correction does not heuristically rewrite that status. SourceRef and evidence validation are unchanged.

Questions persist optional `testsInsightId`. Strict wire proposals use nullable `testsInsightId` / `testsInsightIndex`: existing ID or same-response proposal index, never both; ordinary exploration uses null/null. Invalid links are rejected locally. Stable question IDs, history, retain/retire and importance metadata remain.

## 4. SYNTHESIZE / TEST / CAPTURE / MOVE ON

The prompt asks for regular synthesis attempts and discriminating questions/tests. It permits diagnostic actions only for information needed in reasoning, not implementation of the eventual solution. Observation verification is optional, not a new mandatory confirmation layer. Hypotheses are tested through observations rather than asking users to certify unknown truth.

Capture may persist a useful, unproven hypothesis without creating a direction/input. Directions still represent important work; their `confirmed` status is unchanged. Inputs still refer only to current contradictions or eligible confirmed directions. A hypothesis can inform a direction to investigate uncertainty, using original user context and importance evidence. Related insight records need not produce multiple inputs.

The transient strict output `facilitationDecision: {activity, reason}` names one primary activity and a short decision summary. It is not persisted phase or hidden reasoning. The diagnostics show this explicit value, question/insight links, admission errors and collection reason.

## 5–6. Readiness and additional information

Live strict collection statuses: `collecting | sufficient_for_plan`.

Readiness means the facilitator sees no further question likely to materially improve the future plan. There is no minimum input, message, question or supported-hypothesis count. Zero, one and four inputs are covered by tests. Important uncertainty can remain for future work.

Backend consistency checks require a nonempty reason, organized eligible sources, no still-needed open panel questions and no rejected proposals in the same readiness decision. These do not judge knowledge sufficiency. The old `sufficient_simple_problem` contract remains readable/replayable with its old constraints; it is not offered in the current strict schema or promoted to new readiness automatically.

The PL/EN readiness offer provides Add information and Prepare plan. Additional information is a normal user message through interpreter/cards and facilitator. Readiness is temporarily suspended while it is processed. The model may resume questioning or return to readiness; no backend keyword classifier decides materiality.

Prepare plan explicitly requests a data handoff and reports that generation is not yet available. No fake plan is displayed, and readiness never automatically generates one.

## 7. Preserved components

SourceRef, exact evidence validation, supersessions, inconsistencies, contradiction eligibility, interpreter prompt/flow, interpretation cards, question identity and disposition, direction importance, currentness and input source/deduplication semantics remain. No legacy Engine 2 semantic changes; shared transport edits add metadata and compatibility for selected GPT-6 requests only. Existing mini temperature/max_tokens behavior is tested unchanged. No additional runtime LLM call.

## 8–10. Configuration and semantic A/B evaluation

Default facilitator: `gpt-6-astra`. Existing single configuration: `PROBLEM_V2_FACILITATOR_MODEL`, read by `getProblemV2FacilitatorModel()`. Interpreter remains on the existing default `gpt-4.1-mini`. No fallback from a selected facilitator on API/model access error.

App configuration: set `PROBLEM_V2_FACILITATOR_MODEL=gpt-6-sol` (or `gpt-6-astra`) in the local server environment and restart the server.

```sh
# Offline fixtures/rubric, no calls:
node scripts/eval-problem-v2-semantics.mjs --models=gpt-6-astra,gpt-6-sol --output=/tmp/v2-offline.json

# Same V-clamp pivot, both models, same prompt/schema/context:
node --env-file-if-exists=.env.local scripts/eval-problem-v2-semantics.mjs --live --case=v-clamp-synthesis-pivot --models=gpt-6-astra,gpt-6-sol --output=/tmp/v2-ab.json

# Capture/MOVE ON with uncertainty remaining:
node --env-file-if-exists=.env.local scripts/eval-problem-v2-semantics.mjs --live --case=v-clamp-uncertainty-to-plan --models=gpt-6-astra,gpt-6-sol --output=/tmp/v2-uncertainty.json

# Readiness with non-material and material followups:
node --env-file-if-exists=.env.local scripts/eval-problem-v2-semantics.mjs --live --case=problem-model-readiness-followups --models=gpt-6-astra,gpt-6-sol --output=/tmp/v2-readiness.json
```

The 53-case offline catalog includes existing semantic regressions and three new cases. The V-clamp fixture reconstructs the reported evidence, not the unavailable full 39-message transcript. It does not require a particular mechanical diagnosis.

Reports include prompt/schema hashes, initial context hash, output/admission, per-turn decision, state, questions, readiness, facilitator-call count, per-call usage/cost/latency and review rubric. Human review covers synthesis, evidence/modality, useful hypotheses, discrimination, unnecessary exploration, capture/MOVE ON and readiness timing. JSON validity/admission are separate from semantic quality. No automatic winner or judge call. Scripted followups use the normal interpreter flow and auto-accept interpretation cards as an explicitly documented eval-only policy; the app still waits for user decisions.

Live results on 2026-09-27: one attempt per model; both `TRANSPORT_ERROR` with `ENOTFOUND api.openai.com`. Neither returned usage or content. This does not establish lack of project model access. No successful semantic comparison is claimed.

## 11–14. Usage, cost and verified registry

The current endpoint is non-streaming `/v1/chat/completions`. Raw usage is retained through the existing callback and V2 provider diagnostics, including invalid JSON/empty outputs that still consumed tokens.

Per-call records include ID, operation, requested model, provider response model, selected actual model, input, cached input, cache writes, output, reasoning, total, estimated USD, pricing status/reason/snapshot, raw usage, service tier, latency and success/error. The UI uses server calculations. Unknown model IDs are unpriced rather than matched by prefix; the published mini snapshot has an explicit entry. Unsupported processing tiers/audio categories are unpriced rather than silently billed as standard text.

Verified standard prices on 2026-09-27, USD per million tokens:

| Model | Short input | Cached read | Cache write | Short output | Long input | Long cached | Long write | Long output |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| gpt-6-astra | 10 | 1 | 12.5 | 50 | 20 | 2 | 25 | 75 |
| gpt-6-sol | 2 | 0.2 | 2.5 | 10 | 4 | 0.4 | 5 | 15 |
| gpt-6-luna | 0.1 | 0.01 | 0.125 | 0.5 | 0.2 | 0.02 | 0.25 | 0.75 |
| gpt-4.1-mini | 0.4 | 0.1 | — | 1.6 | same | same | — | same |

Source/version lives in `problemV2Pricing.js`; the old legacy billing registry was not changed. These are estimates for standard text processing, not invoices, taxes, FX or billing adjustments.

Sources opened and checked:

- [Official API pricing](https://developers.openai.com/api/docs/pricing).
- [GPT-4.1 mini pricing](https://developers.openai.com/api/docs/models/gpt-4.1-mini).
- [Chat Completions usage fields](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create).
- [Prompt caching accounting](https://developers.openai.com/api/docs/guides/prompt-caching).
- [GPT-6 request compatibility](https://developers.openai.com/api/docs/guides/latest-model).

For each request, let `I = prompt_tokens`, `C = prompt_tokens_details.cached_tokens`, `W = prompt_tokens_details.cache_write_tokens`, `O = completion_tokens`:

```text
ordinaryInput = I - C - W
callEstimatedCostUsd = (ordinaryInput * inputRate
                       + C * cachedInputRate
                       + W * cacheWriteRate
                       + O * outputRate) / 1_000_000
session priced subtotal = SUM(each available call estimate)
```

C and W are subsets of I, not extra total tokens. Optional omitted categories contribute zero to the estimate but are kept as null where not reported. Reasoning and rejected prediction tokens are already included in O, so no second output charge. Invalid negative/inconsistent category counts are unpriced. Total tokens come from provider usage, with I+O as fallback when both are known.

GPT-6 long-context rates apply only when **that call's input exceeds 272,000**, including cache tokens. All rates for that request switch; cumulative session usage and completion length do not select the tier. Tests cover the exact boundary and a 450,000-input-token session composed of short requests.

Illustrative accounting test, **not a live model benchmark**: I=10,000, C=4,000, W=2,000, O=1,000 costs Astra $0.119 and Sol $0.0238. Actual fixture tokens/costs are unavailable due to DNS failure.

## 15–16. Why the old $0.0073 was misleading

Previously, `callProblemV2Llm` used a local snapshot table containing only mini. It subtracted cached reads correctly for that model, but did not persist the cache breakdown, provider raw usage or a per-call ledger. Astra had no price, producing `costUsd=null`. `recordUsage` added input+output for interpreter/facilitator/clarification calls but added `costUsd || 0`. Thus the token total covered all operations, while the dollar amount was only a priced subset. Cached input was included in input, not added as a third total category.

229,438 denotes cumulative input+output across operations, not a single context window or necessarily only facilitator usage. Given only that total and $0.0073, the exact historical full cost cannot be recovered. There is no original session/per-call usage trace for the reported session in this task. Do not treat the historical partial cost as the price of 229,438 Astra tokens.

Migration retains old aggregates as `legacyUsage`, labels them incomplete, and never invents model attribution/cache counts or retroactive cost. New records aggregate per model and expose individual missing-cost reasons. The compact summary shows an estimated priced subtotal with a partial indicator; expanded diagnostics show model/call/available usage and reason. Entirely unpriced sessions show unavailable rather than $0.

A deterministic mocked-provider regression (not the historical session) now costs $0.004212: mini 100 input/20 output ($0.000072) plus Astra 200 input, including 40 cached, and 50 output ($0.00414).

## 17. Context audit and measurements

Only the standalone `actionPlanDirections` and `actionPlanInputs` copies were removed. Complete records still exist in `actionPlanState.directions/inputs`, with additional eligibility information. Tests prove preservation of statements, sources and conversation.

Measurements on the reconstructed V-clamp pivot before any new insight:

| Measurement | Characters |
|---|---:|
| Original baseline context | 5,334 |
| Current context with removed duplicates reinserted | 5,355 |
| Current context after deduplication | 4,588 |
| Savings from this deduplication alone | 767 |
| Original prompt | 16,585 |
| Current prompt | 21,207 |
| Original serialized schema | 5,269 |
| Current serialized schema | 6,409 |

The 21-character difference between baseline context and reconstructed pre-dedup context is the empty `problemInsights` field. Net context reduction from baseline is 746 characters. Prompt/schema growth exceeds that saving; this change does not claim an immediate reduction in request cost. The intended reduction in unnecessary turns requires semantic live evaluation.

Question history (including answered/retired), inline linked question text and evidence quotations are retained. Their placement carries conversation/provenance context; no lossy removal or summary call was introduced. Insight eligibility references evidence by array position rather than serializing another copy of every quote. No live input-token before/after measurements are available.

## 18. Validation

- V2: 196 unit/regression tests across 14 files passed (included in full run).
- Full unit suite: 797 tests across 49 files passed.
- `npx tsc -b --pretty false`: passed.
- `npm run build`: passed; existing large-bundle warning remains.
- `git diff --check`: passed.
- Offline semantic harness: 53 fixtures enumerated for Astra/Sol; no model judgments implied.
- Live A/B: attempted both requested models; failed on DNS before response.

Coverage includes insight persistence, exact observation/hypothesis evidence, fabricated/assistant sources, status changes, stale evidence after correction, question links and retention, readiness at different input counts, normal pipeline after readiness, material/non-material reassessment, unchanged importance/contradiction/input paths, model configuration and payload parity, actual response model, empty/malformed-output usage, per-model costs/cache writes/reasoning, missing/unknown pricing, per-call long-context threshold, migration and diagnostic rendering.

## 19. Remaining risks and future Action Plan contract

- Semantic behavior and Astra/Sol comparison remain unverified live; the prepared rubric must be applied to real outputs.
- The existing 3,000 completion-token limit and 35-second timeout remain. More structured output could hit them; no evidence currently justifies changing them. Empty/truncated failures retain reported usage and do not silently fall back.
- Histories and call ledger still grow. No aggressive context compression or endpoint size-limit change was introduced.
- Unknown model snapshots or non-standard service tiers require a verified registry entry; estimates remain unavailable otherwise.
- The client-owned diagnostic ledger is not a provider billing ledger. Historical totals cannot be repaired without per-call records.
- Plan generation remains intentionally absent. The handoff provides original user messages with kind, question context, insights with evidence currentness, contradictions, corrections/inconsistencies, directions/inputs and all non-retired hypotheses. Backend does not classify hypothesis importance heuristically.

Future generator product contract (documentation only): normally three steps, each with 2–3 concrete actions; horizons chosen semantically by the generator, not hardcoded dates. A genuinely trivial problem may use a shorter structure with a brief semantic reason, never message counts or keywords. Important unresolved hypotheses may become early verification work. No generator, output schema or extra call for this future feature is implemented here.
