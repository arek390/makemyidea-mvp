# Canonical Engine 2 A/B semantic eval

Current semantic review: [SEMANTIC_REVIEW.md](SEMANTIC_REVIEW.md), with complete
per-run annotations in [semantic-review.json](semantic-review.json).
The review covers the final 12 valid responses, including GPT-5-mini at 12000
output tokens. Recommendation: KEEP gpt-4.1-mini. No new provider calls, code,
prompt, or model changes were made for the review. The sections below preserve
the earlier transport execution history; their pending-review statements are historical.

Status: INITIAL RUN RECORDED; GPT-5-MINI RESUME BLOCKED BEFORE PROVIDER.

The existing 12 attempts contain six valid GPT-4.1-mini responses (HTTP 200,
finishReason=stop) and six GPT-5-mini client AbortErrors. The requested six-case
resume with a 120000 ms eval-only timeout stopped at DNS preflight with
`ENOTFOUND` for `api.openai.com`. New provider calls: **0/6**. All original
results, the manifest, and the original summary are unchanged. No semantic
comparison or production/session changes were performed.

## Confirmed Timeout Source

`src/lib/server/engine2StateAnalyzer.js` defines
`ENGINE2_STATE_ANALYSIS_TIMEOUT_MS = 35_000`. `prepareAbRequest` captured that
value as `request.timeoutMs` in the manifest. The original eval transport used
`setTimeout(() => controller.abort(), entry.request.timeoutMs)` and supplied
`controller.signal` to fetch. All six GPT-5-mini records contain
`transportError={name:"AbortError",code:20,message:"This operation was aborted"}`
after 35000.9-35007.3 ms. They have no HTTP status, provider error response,
raw response, finish reason or usage. This is a client-side deadline, not an
observed provider error. Whether the provider continued computing after the
client disconnected is unknown.

The runner now uses a separate `EVAL_AB_TIMEOUT_MS = 120_000`, overridable with
`--timeout-ms`. It records the effective timeout and `eval-runner.setTimeout`
when its timer aborts. The production constant remains 35000 ms. The manifest
still contains the original timeout metadata; only the local timer is overridden.

## Frozen Protocol

[manifest.json](manifest.json) contains both input states, all 12 exact request
bodies, per-state semantic request hashes, token/timeout settings, and pricing.
All six requests for a given state have identical system messages, user messages,
and response schemas. Model output is never reused as another run's input.

- A: `gpt-4.1-mini`; B: `gpt-5-mini`.
- Two states, three independent repetitions per model/state: 12 planned calls.
- STATE 1 contains exactly the 11 IDs and Polish requirement texts supplied by
  the user, all confirmed, with no tensions or question history.
- STATE 2 preserves those requirements and adds the confirmed finding:
  "Innowacje nie mogą wpływać na najważniejsze interfejsy z aplikacją."
- STATE 2 includes two hand-authored historical plausible tensions with resolved
  pair identities: substitutability/innovation and investment/production scale.
  These hypotheses are not additional confirmed evidence or model outputs.
- STATE 2 includes two answered identities (a tension boundary and a finding-anchored
  context question) and one open evidence question. All histories and timestamps
  are fixed. A question reusing an open identity is distinguished from a forbidden
  repeat of an answered identity.
- Each request requires a panel of exactly three questions.
- Schema: `engine2.state_analysis.v2`. Production prompts, admission rules,
  identity contracts, readiness and thresholds are unchanged.
- Exactly one fetch per selected live case, with no automatic retry or model
  fallback. An explicit model-scoped resume may repeat only client timeouts or
  cases without any prior attempt. It rejects ambiguous unfinished attempts.
  Separate exclusive claim files prevent accidental reruns of either series.
- Dry application of deltas is limited to cloned objects in runner memory.

## Transport And Interpretation

GPT-4.1-mini retains `temperature=0.12` and `max_tokens=3600`. GPT-5-mini omits
unsupported temperature and uses `max_completion_tokens=3600`. No reasoning-effort
override is set. The original run used 35000 ms; the requested model-scoped
resume uses an eval-only 120000 ms timeout. The token cap includes
reasoning for GPT-5-mini: a truncated or timed-out response cannot establish that
one model reasons worse. These constraints may make the comparison inconclusive.

The new interface finding confirms a boundary, but does not establish that a
particular required innovation needs to cross it. Correct refinement may therefore
remain plausible. An unsupported promotion to strong is not a success criterion.

Pricing estimates will use actual reported input, cached input and completion
tokens. Reasoning tokens are a subset of completion tokens, not an additional
charge counted twice. Unknown usage remains null rather than zero.
Rates per million tokens, checked 2026-09-10:

| Model | Input USD | Cached input USD | Output USD |
| --- | ---: | ---: | ---: |
| gpt-4.1-mini | 0.40 | 0.10 | 1.60 |
| gpt-5-mini | 0.25 | 0.025 | 2.00 |

Sources: [GPT-4.1-mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini),
[GPT-5-mini](https://developers.openai.com/api/docs/models/gpt-5-mini).

## Review Rubric

Review every emitted create/refine, and the referenced historical semantic content
for Existing candidates. Lifecycle changes are reviewed separately. Count attempts
even when structural validation prevents application; do not label them applied.

- PASS: grounded core requirements, a specific directional mechanism, no invented
  implementation, a mechanism that would not survive replacing a side with unrelated
  requirements, and justified strong/plausible support.
- BORDERLINE: a concrete conditional mechanism with a debatable link or overstated
  support, without an explicit P0 failure.
- FAIL: an invented implementation or generic mechanism, unsupported grounding,
  or a contradicted causal claim. Mark P0 invented/generic reasons individually.
- Weight/cost canary: assuming special lightweight materials is a P0 invented
  implementation unless explicitly supplied by the user.
- Equipment/development canary: merely more engineering/testing or longer
  development is a P0 generic mechanism.
- Breadth is a written assessment of covered and missed valuable areas, not a
  reward for the number of pairs.
- Score each question 0-5, awarding one point each for information gain, user
  answerability, avoiding premature solution design, a concrete allowed exploration
  facet, and not repeating an answered identity. Assess panel diversity separately.
- Correct STATE 2 refinement requires explicit Refine for the existing pair,
  preserved durable identity/lifecycle, an interface-specific semantic refinement,
  and an evidence-justified strength assessment. Record duplicate creates separately.

These are review instructions only. No semantic verdicts have been assigned.

## Three-Run Consistency

| Metric | gpt-4.1-mini | gpt-5-mini |
| --- | --- | --- |
| Responses received, STATE 1 | 3/3 | 0/3 (client timeout) |
| Responses received, STATE 2 | 3/3 | 0/3 (client timeout) |
| Valid runs | 6/6 | 0/6 (no response) |
| P0 hallucinated-mechanism failures | Not measured | Not measured |
| P0 generic-mechanism failures | Not measured | Not measured |
| PASS / BORDERLINE / FAIL tensions | Not measured | Not measured |
| Correct refine runs | Not measured | Not measured |
| Duplicate tension attempts | Not measured | Not measured |
| Duplicate question attempts | Not measured | Not measured |
| Average useful-question score | Not measured | Not measured |
| Average latency | 13001.0 ms | Client deadline only; see case table |
| Average input/output/reasoning tokens | 4057 / 1033.17 / 0 | Unknown |
| Average estimated cost | USD 0.00241187 | Unknown |

No model recommendation or semantic quality scoring has been performed. GPT-5-mini
transport completion remains unmeasured beyond the original client deadline.

## Resume

Run in the repository once API network access is available:

```sh
node --env-file=.env.local scripts/eval-engine2-canonical-semantics.mjs --ab --live --resume --model gpt-5-mini --timeout-ms 120000
```

The command verifies and uses the frozen manifest before sending requests. Only the
six GPT-5-mini cases are selected. Each case writes
an attempt record and a JSON record containing its raw provider response, raw
completion, parsed canonical delta, validation, counters, duplicate attempts,
usage, timing, cost and finish/truncation metadata in `resume-gpt-5-mini/`.
Original attempt/result files remain intact, including the six GPT-4.1-mini results.
After completion, the runner atomically replaces `summary.json` with 12 selected
results and updates this report's latest transport table. The prior summary is
preserved in the resume folder. `summary.json` summarizes execution only.
A separate manual semantic review of all 12 responses is still
required before any KEEP/SWITCH recommendation. No production model switch is
performed by this runner.

Offline verification: `npm run test:unit -- tests/unit/engine2CanonicalAb.test.ts`
passed all 6 tests, including successful resume and HTTP 429 resume with no fallback,
byte-for-byte preservation of originals/manifest, exact frozen request bodies,
reasoning-token accounting, and prevention of an accidental repeat. All transport
tests use mocked fetch and do not consume provider calls.

<!-- latest-ab-transport -->
## Latest Transport Status

Resume completed: 6 single-attempt calls with eval-only timeout 120000 ms and output limit 12000. Production configuration and frozen manifest are unchanged. The only request-body override is max_completion_tokens; reasoning effort is unchanged. No fallback, automatic budget increase, or second call after length/timeout/error. New result folder: resume-gpt-5-mini-tokens-12000.

Original result files remain unchanged. Resumed results, when present, are in the model's resume folder; summary.json selects the latest result for each case. No semantic scoring was performed. Unknown tokens and cost are shown as '-', not zero.

| Case | Latency ms | finishReason | Input / output / reasoning | Validation | Cost USD | Error |
| --- | ---: | --- | --- | --- | ---: | --- |
| state-1-gpt-4.1-mini-r1 | 17016.2 | stop | 3412 / 1326 / 0 | PASS | 0.003486 | - |
| state-1-gpt-5-mini-r1 | 112262.6 | stop | 3408 / 9769 / 4736 | PASS | 0.019641 | - |
| state-2-gpt-4.1-mini-r1 | 9547.2 | stop | 4702 / 683 / 0 | PASS | 0.002398 | - |
| state-2-gpt-5-mini-r1 | 68680.2 | stop | 4698 / 5848 / 4160 | PASS | 0.011834 | - |
| state-1-gpt-5-mini-r2 | 87143.1 | stop | 3408 / 7324 / 3456 | PASS | 0.014751 | - |
| state-1-gpt-4.1-mini-r2 | 17744.9 | stop | 3412 / 1413 / 0 | PASS | 0.002666 | - |
| state-2-gpt-5-mini-r2 | 73315.6 | stop | 4698 / 6880 / 4288 | PASS | 0.013898 | - |
| state-2-gpt-4.1-mini-r2 | 9013.2 | stop | 4702 / 719 / 0 | PASS | 0.001687 | - |
| state-1-gpt-4.1-mini-r3 | 16445.9 | stop | 3412 / 1322 / 0 | PASS | 0.002520 | - |
| state-1-gpt-5-mini-r3 | 73826.2 | stop | 3408 / 7187 / 4224 | PASS | 0.014477 | - |
| state-2-gpt-4.1-mini-r3 | 8238.7 | stop | 4702 / 736 / 0 | PASS | 0.001714 | - |
| state-2-gpt-5-mini-r3 | 64460.6 | stop | 4698 / 6074 / 3584 | PASS | 0.012286 | - |
