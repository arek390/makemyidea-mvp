# MakeMyProblem V2: captured duplicate-question failure repair

## Evidence and reproduction

The supplied diagnostic export is preserved unchanged in `problem-v2-phase1.1-invalid-facilitator-output.json` beside this report. That file was absent before this task and was copied from the user's attachment. It contains the real raw model response, message/source IDs, current questions, retired history, and original failure diagnostics. It contains no API key.

Byte-for-byte comparison with the attachment passed. Export SHA-256: `af307ecc3e36876bc154f138caf9866c9bb7937d5e227998da9963472684e8ba`.

Before editing runtime code, replaying its parsed response through the existing validator, semantic admission and question guard produced:

```json
{
  "validationErrors": [],
  "stagedContradictions": 1,
  "rejectedContradictions": [],
  "relationErrors": [],
  "questionsBeforeGuard": 2,
  "questionsAfterGuard": 0,
  "rejections": ["EXACT_QUESTION_ALREADY_ASKED", "EXACT_QUESTION_ALREADY_ASKED"],
  "oldSuccessGate": false
}
```

The initial hypothesis was **correct**. The exact failure path was:

1. `callProblemV2Llm` parsed the complete raw JSON and returned a successful provider result. This captured payload satisfied the response shape, both question objects, and source-reference structure.
2. `validateFacilitatorOutput` reported no errors.
3. `admitSemanticOutput` validated both exact original user references and staged one contradiction with a backend ID. No relation or candidate rejection occurred.
4. `prepareQuestionPanel` rejected both questions solely because they exactly matched current questions; the resulting panel was empty.
5. `facilitateProblemV2` evaluated `result.call.success && validated.questions.length > 0 && panel.questions.length > 0`. The final clause was false. It changed call success to false and set `INVALID_FACILITATOR_OUTPUT`.
6. `runProblemV2`'s inner `facilitate` returned at `if (!result.call.success) return finish(result.call.error)`, before committing staged semantic state or clearing `pendingOperation`.

There was **no thrown question-validation exception before admission**. Admission had already succeeded in staged state. The broad application gate discarded its result and hid staged admitted IDs in diagnostics. A local duplicate rejection was therefore misreported as an invalid overall payload. No additional cause was found in the captured path. Existing lifecycle accounting itself was correct: two current/open questions and two retired ones.

## Smallest runtime separation

`validateFacilitatorOutput` now explicitly distinguishes structural failure from local invalid question candidates. The required top-level object/array contract, maximum question count, and exploration-memory element types are validated before any state can commit. Empty question arrays are valid. Missing/wrong top-level fields fail safely. Individual malformed/empty question objects are rejected locally with `INVALID_QUESTION`; exact duplicates retain `EXACT_QUESTION_ALREADY_ASKED`. Rejection indexes refer to the original question array, even when earlier candidates were filtered.

`facilitateProblemV2` now bases whole-operation success on provider success and structural usability, **not on admitted question count**. Existing fields expose call success, generated/applied counts, candidate arrays, admitted IDs, relation errors, validation errors and local question rejections. No additional diagnostics subsystem was added. Structural failures still commit nothing and retain the existing retry path. Provider/parse failures retain transport error handling.

`runProblemV2` commits the staged semantic result on a structurally usable successful response. It then applies the independent question delta:

- A genuinely new admitted question/verification creates a replacement panel using the existing retirement rules.
- No admitted new question means preserve current IDs, statuses and history, clear the pending operation, and append no empty/repeated assistant message.
- Already open verification links can be retained without rebuilding a panel or retiring unrelated current exploration.

The no-empty-message rule matters: an empty assistant message would itself fail session validation on the next request. Regression coverage explicitly reads the returned session and sends the next user message.

Dependent semantic-state handling is unchanged. Supersessions/inconsistencies/resolutions remain one conservatively atomic batch. An invalid relation rolls that batch back and blocks new contradiction admissions that might depend on it (`UNSAFE_SEMANTIC_UPDATES`). Independent valid questions still survive; local question rejection does not roll back valid relations or contradictions. This repair deliberately does not introduce a new semantic dependency graph or weaken provenance validation to salvage uncertain relations.

## Why repetition was encouraged

The model did receive both current questions and retired history, with IDs and correct statuses. Context loss was not the cause. The Phase 1.1 prompt discouraged semantic repetition, but still said “Ask 1 to 3”; the JSON schema required `minItems: 1`, and application success required a nonempty panel. It did not clearly define an empty question delta as “leave current questions available.” These constraints created pressure to emit questions every turn. That is a supported explanation of contract pressure, not proof of the model's internal reasoning on this particular call.

The schema now permits **0–3 new questions**. The prompt explicitly says current questions are already available, must not be returned again, and `questions: []` is valid even when admitting contradictions or other semantic updates. New questions should replace the panel only when genuinely useful; no paraphrase merely to meet a count. The exact-duplicate guard and same-call semantic comparison remain. The conservative reason contract, correction semantics and singular-address instruction were not changed.

## Captured-output regression and files changed

`tests/unit/problemV2CapturedFailure.test.ts` reads the real export and replays its exact `facilitatorCall.rawOutput` through the real shared router, JSON parsing, semantic admission and application. Only provider transport is stubbed. The fixture reconstructs the stored session from the export's full context; timestamps/session boilerplate are supplied because the export omitted them. Message IDs, source text, interpretations and question IDs/text/statuses remain those captured. Its three user messages are asserted equal to the first three messages of the existing seven-turn scenario.

The primary regression proves: success, one admitted/current contradiction with the captured reason and evidence, two exact duplicate rejections, zero questions applied, unchanged current questions, two open questions, no empty assistant message, no pending-operation block, and successful handling of the next user message. Other cases cover mixed duplicate/new questions, rejected contradiction with an independent valid question, empty/locally invalid questions, successful no-op, existing contradiction identity, malformed top-level payloads, dependent relation rollback, existing verification retention and valid supersession with no new questions.

Files changed in this repair:

- `src/lib/server/makemyproblem-v2/problemV2Facilitator.js`: zero-minimum schema, question contract, explicit structural gate and local rejection diagnostics.
- `src/lib/server/makemyproblem-v2/problemV2Flow.js`: semantic application independent of question delta; preserve a no-op panel and avoid blank messages.
- `src/lib/server/makemyproblem-v2/problemV2Evidence.js`: corrected staging comment only; evidence/admission logic unchanged.
- `tests/unit/problemV2CapturedFailure.test.ts` (new): 19 captured-output/related boundary regressions.
- `tests/unit/problemV2Phase11.test.ts`: repeated-only panel is now successful and the next message can continue.
- `tests/unit/problemV2Flow.test.ts`, `tests/unit/problemV2Evidence.test.ts`: failure/retry fixtures now use a structurally invalid question field, not a valid empty list.
- `tests/unit/problemV2MemoryAndNoInformation.test.ts`: malformed top-level memory type fails without committing; corrected retry succeeds.
- `tests/fixtures/problemV2Semantics.mjs`: zero-new-question expectations and a live-review no-regeneration case.
- `src/makemyproblem-v2/README.md`: current contracts and repair link.
- `docs/makemyproblem-v2-phase1.1-validation.md`: historical-report notice linking to the corrected behavior; old results preserved as historical.
- `docs/debug/problem-v2-phase1.1-invalid-facilitator-output.json` (new): unmodified user diagnostic export.
- `docs/debug/problem-v2-runtime-repair.md` (new): this report.

No changes to SourceRef, evidence checks, contradiction identity, correction/currentness rules, session migration, interpretation cards, clarification behavior, TRIZ or legacy Engine 2. No new LLM call, retry loop, embeddings or similarity/keyword subsystem. Existing Phase 1.1 open/answered/retired lifecycle remains intact.

## Validation

Final checks on 2026-09-26:

| Command | Result |
| --- | --- |
| `npx vitest run tests/unit/problemV2CapturedFailure.test.ts` | **19 passed**. Real captured output replay plus boundary regressions. |
| `npx vitest run tests/unit/problemV2*.test.ts` | **102 passed, 9 files**. Includes the existing seven-turn Phase 1.1 scenario and unchanged `problemV2Architecture.test.ts` isolation test. |
| `npm run test:unit` | **703 passed, 44 files**. |
| `npx tsc -b --pretty false` | Passed, exit 0. |
| `npm run build` | Passed, including its TypeScript check. Existing warnings: missing build-time Supabase configuration disables auth in this build; large bundle warning remains. |
| `git diff --check` | Passed. Untracked V2 files were additionally checked using `git diff --no-index --check /dev/null <file>` across 17 relevant source/test/docs files; no whitespace errors. |
| `npx playwright test tests/e2e/problemV2.spec.ts --workers=1` | **Blocked** before browser assertions: sandbox denies listening on `127.0.0.1:5173` (`EPERM`). |
| `npx playwright test tests/e2e/problemV2.spec.ts --list` | Passed discovery: **7 tests**. Discovery is not a browser execution pass. |
| `node scripts/eval-problem-v2-semantics.mjs` | Offline fixture output succeeded: **30 cases**, seven-turn scenario, zero live calls, verdict `NOT_EVALUATED`. |
| `node scripts/eval-problem-v2-semantics.mjs --live` | **Unavailable**: `OPENAI_API_KEY` is not configured in this process; exits 1 with an explicit explanation. |

Observed repaired diagnostics from the exact captured-output regression: call success true, error null, one contradiction candidate/admission, one admitted ID, two generated questions, zero applied questions, two `EXACT_QUESTION_ALREADY_ASKED` rejections, no rejected contradictions/relation errors/validation errors, two open questions and no pending operation. Existing two historical questions remain retired. The next user message succeeds and reaches its interpretation card without an extra regeneration call.

Deterministic replay proves handling of the supplied response, not the probability of future model semantic correctness. The seven-turn scenario was executed with controlled model proposals; a live/manual model rerun and browser execution remain unverified in this environment.

## Remaining limits

A structurally usable response containing only locally rejected independent candidates now succeeds without a pending-operation dead-end. It may make no conversational progress and leave no new questions; the user can still submit a new message. The model can still produce repeated/paraphrased questions or incorrect semantic judgments. The existing relation batch conservatively withholds all new contradiction admissions on relation errors because unknown dependencies cannot safely be inferred. This is exposed in diagnostics and no longer makes question no-ops fail. Genuine structural/provider/session failures still use existing error/retry behavior; malformed JSON or an unavailable provider is not converted into false success.
