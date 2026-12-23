# MakeMyProblem V2 facilitator resilience

Implemented locally on 2026-10-09. Production deployment and live provider latency are not verified.

## Policy

The primary model remains `gpt-6-astra` (the existing `PROBLEM_V2_FACILITATOR_MODEL` override is retained for evaluations). Only a `TIMEOUT` from that primary enables one additional attempt using `gpt-4.1-mini`. An explicitly overridden non-Astra primary never triggers this policy. There is no third attempt, interpreter rerun, preprocessing, semantic repair, or legacy generator.

Both attempts use identical system/user instructions, context, strict schema and the existing 3000-token setting; the client sends `max_completion_tokens` without temperature to Astra and `max_tokens` with the existing temperature to mini. Prompt, response schema, context builder and semantic validators are unchanged. Reasoning settings have not been changed.

The retry is completed before response validation or state application. Failed transport never reaches the schema validator. JSON parsing/empty/truncated/refused responses are distinguished from transport failures. A structurally invalid response never reaches semantic admission. Local semantic candidate rejection retains the existing behavior: independent admissible questions and state changes can survive. Valid zero-question responses are successes and do not trigger fallback.

## Time limits

`vercel.json` explicitly sets `api/problem_v2.js` to `maxDuration: 60` seconds. [Vercel duration documentation](https://vercel.com/docs/functions/configuring-functions/duration) supports this per-function configuration; 60 seconds also fits Hobby without Fluid Compute. CLI inspection of the linked project's current settings failed in the restricted environment, so its current deployed limit/Fluid setting is unknown. The configuration takes effect only on deployment.

The client uses native `fetch` and `AbortController`, with no SDK retries. One timer covers the fetch and response-body read, is cleared in `finally`, and produces `OPENAI_REQUEST_TIMEOUT` in either phase. Other V2 LLM operations retain their 35000 ms per-call timeout and do not inherit automatic fallback.

| Environment variable | Default | Accepted integer range (ms) |
| --- | ---: | --- |
| `PROBLEM_V2_FACILITATION_TOTAL_MS` | 45000 | 10000–55000 |
| `PROBLEM_V2_FACILITATION_PRIMARY_MS` | 25000 | 1000–50000 |
| `PROBLEM_V2_FACILITATION_FALLBACK_MS` | 15000 | 1000–50000 |
| `PROBLEM_V2_FACILITATION_RESERVE_MS` | 5000 | 1000–min(10000, total−2000) |

Unset, fractional, invalid or out-of-range settings use their defaults. These settings are facilitator-only. They cannot extend the 60000 ms HTTP request ceiling, which is tested against the Vercel configuration.

The handler establishes the request deadline before reading the body. The flow carries it across earlier interpretation work. Direct runtime calls establish the same ceiling on entry. At facilitation start:

```text
operationDeadline = min(start + totalMs, requestDeadline)
providerDeadline = operationDeadline - reserveMs
primaryTimeout = min(primaryMs, remaining - min(fallbackMs, floor(remaining / 2)))
fallbackTimeout = min(fallbackMs, remaining at fallback start)
```

The fallback reservation applies only to Astra. Each timeout is recomputed using the remaining shared budget. Default standalone facilitation allows up to 25 s + 15 s of provider waiting, plus 5 s reserved for validation, state application and response serialization. If an interpreter used 30 s of the same request, the provider attempts get at most 12.5 s each, leaving 5 s before the request ceiling. No available provider time means `FACILITATION_BUDGET_EXHAUSTED`, zero new provider calls and a resumable session. If the deadline is exhausted after the first attempt, diagnostics expose `fallbackSkippedReason` instead of starting another request.

The reserve is scheduling headroom, not a guarantee against process termination, event-loop blocking, slow client connections or platform failures. Both provider waits are bounded; synchronous validation/serialization cannot be preempted by a JavaScript timer. The browser owns session snapshots; a response lost before reaching the browser does not become a durable server-side session.

## Diagnostics and state

The operation reports `primaryModel`, `resultModel` (accepted result only), `attemptCount`, `fallbackReason`, `fallbackSkippedReason`, total operation latency and effective time budget. Each attempt retains requested/response model, elapsed time, timeout, request ID, `finishReason`, raw usage/output, token counts including reasoning, estimated cost, provider error and separate `transportStatus`, `transportError`, and `validation.structure` / `validation.semantic` states.

Structure status is `not_run`, `passed` or `failed`; semantic status is `not_run`, `passed` or `with_rejections`. A timeout's absent payload is not labelled `INVALID_SCHEMA`. Attempt records are included in both full and compact diagnostics and recorded individually in the session usage ledger. The top-level final-call summary is not recorded again, preventing double billing in the ledger. Missing cost/usage remains `null`; the UI displays unavailable estimates and partial known cost, never a zero estimate for a timed-out attempt.

On failure, existing messages, interpretations, questions, insights, directions, inputs and evidence state survive. `pendingOperation: facilitate` remains available to manual retry. On success, the existing flow applies results once, clears pending state and appends only genuinely new nonempty question messages. A second retry after success returns `NOTHING_TO_RETRY`.

| Scenario | Behavior |
| --- | --- |
| Astra success, including zero questions | One attempt, normal validation/application, no fallback |
| Astra timeout → mini success | Two attempts, normal validation/application once |
| Astra timeout → mini timeout | No semantic application; retained state and manual retry |
| Astra timeout → invalid mini JSON/schema | No third attempt; invalid result rejected, manual retry |
| Either model proposes invalid evidence | Existing local semantic rejection; independent valid results retain normal treatment |
| HTTP error, network failure, invalid Astra JSON/schema, refusal, truncation | No automatic fallback; explicit error and manual retry |
| Shared budget exhausted | No further request; retained state and manual retry |

## Verification

- `npx vitest run --silent`: **828 tests passed, 50 files**, including 29 new resilience cases and two new bilingual diagnostic rendering cases.
- Resilience tests exercise the real client/router/facilitator/flow with mocked HTTP and fake timers, including abort before headers, during successful body reading and during HTTP-error body reading. They cover four interpretation confirmations, two failed attempts, manual retry, exact request parity, semantic rejection, usage records, zero-question success, configuration bounds and a preceding interpreter in the same request.
- The isolation architecture test still prohibits any transitive V2 dependency on Engine 2 / TRIZ.
- Prompt/schema/context-builder/validator source compared with the pre-change snapshot: byte-identical.
- Production build passes (TypeScript + Vite); existing warnings about missing build-time Supabase settings and bundle size remain.
- Browser regression added for retained session storage, reload and retry. Browser execution is blocked before assertions: sandbox denies binding `127.0.0.1:5173` (`EPERM`).
- Playwright discovery succeeds: nine browser tests. Targeted ESLint and whitespace checks pass.
- No live OpenAI calls or production deployment were performed. Mocked success verifies application behavior, not model quality or expected live latency. Mini can meet the same schema while producing different semantic judgments; existing evidence checks remain mandatory.

## Files changed for this task

| File | Change |
| --- | --- |
| `src/lib/server/openaiClient.js` | Normalize fetch/body timeouts, retain response diagnostics and classify invalid facilitator HTTP JSON |
| `llm/llmRouter.mjs` | Recognize malformed HTTP JSON as a parse error |
| `src/lib/server/makemyproblem-v2/problemV2FacilitationTransport.js` | New bounded facilitator-only fallback policy |
| `src/lib/server/makemyproblem-v2/problemV2Model.js` | Document primary-model selection and fallback scope |
| `src/lib/server/makemyproblem-v2/problemV2Llm.js` | Configurable facilitator timeout and transport/structure telemetry |
| `src/lib/server/makemyproblem-v2/problemV2Facilitator.js` | Early failure gates, single semantic validation/application input, validation status |
| `src/lib/server/makemyproblem-v2/problemV2Flow.js` | Carry request deadline and record every attempt once |
| `src/lib/server/makemyproblem-v2/problemV2Usage.js` | Persist per-attempt outcome/validation diagnostics |
| `api/problem_v2.js` | Establish the request deadline on handler entry |
| `vercel.json` | Explicit per-endpoint 60-second maximum duration |
| `src/makemyproblem-v2/types.ts` | Types for attempts, validation and budget diagnostics |
| `src/makemyproblem-v2/ProblemV2Diagnostics.tsx` | Display/export both attempts with explicit unavailable costs |
| `tests/unit/problemV2FacilitationResilience.test.ts` | Transport, retry, budget and state regressions |
| `tests/unit/problemV2DiagnosticsRendering.test.ts` | Bilingual attempt/cost rendering regressions |
| `tests/e2e/problemV2.spec.ts` | Browser error/reload/retry regression |
| `src/makemyproblem-v2/README.md` | Link the recovery contract |
| `docs/makemyproblem-v2-facilitator-resilience.md` | Policy, limits, scenarios, verification and deployment caveats |
