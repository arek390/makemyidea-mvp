# MakeMyProblem V2 Action Plan input collection

Implemented from the existing canonical V2 workspace. This feature intentionally changes facilitator prompt/schema/context; it is a new semantic baseline, not a continuation of the previous prompt-frozen model experiment. No Action Plan is generated or enabled.

## Persistent and wire contracts

Session version 3 adds:

- `actionPlanDirections: Array<{ id, statement, contextEvidence: SourceRef[], importanceEvidence: SourceRef[], status: 'candidate' | 'confirmed' | 'deprioritized', decisionReason: string | null, createdAt }>`.
- `actionPlanInputs: Array<{ id, statement, sources: Array<{ kind: 'contradiction' | 'confirmed_direction', sourceId }>, createdAt }>`.
- `inputCollection: { status: 'collecting' | 'sufficient_simple_problem', reason: string | null }`.

Statements are facilitator synthesis. Context and significance evidence remain exact original-user SourceRefs. There is no persisted numeric importance score or independent input currentness flag. No post-hoc input merge lifecycle exists.

Persisted importance-question metadata is `{ directionId, anchor1, anchor10 }`. The wire proposal additionally has `directionIndex`: exactly one of directionId/directionIndex is populated. Question text is the stem, and backend rendering appends both anchors into the stored text seen by the UI, interpreter, clarification call and facilitator. This avoids a second renderer or any need to parse question text to recognize its purpose.

Expanded facilitator output adds:

- `actionPlan.directions`: direction create/update proposals (`directionId: null` or an existing backend ID), with statement, contextEvidence, importanceEvidence, status, decisionReason.
- `actionPlan.inputs`: input create/attach proposals (`inputId: null` or existing ID), with statement and sources.
- Each source proposal has `{ kind, sourceId, proposalIndex }`; exactly one reference is populated. Indices refer to the same response's contradiction or direction proposals. Only successfully admitted sources resolve.
- `actionPlan.collection`: explicit semantic status and explanation.
- `questionDisposition: { retain: string[], retire: string[] }`.

Backend IDs and timestamps are assigned after validation. Existing direction/input statements cannot silently change scope. Exact replay identity reuses records; semantic paraphrase deduplication remains Astra's responsibility. Additional sources attach to an existing canonical input; one source cannot belong to two inputs.

## Evidence and eligibility

`problemV2Evidence.js` is unchanged. Contradictions qualify as input source material using existing admission/currentness, with no importance step or copied evidence. An input is currently eligible if at least one source is eligible. A confirmed direction additionally requires currently eligible context/significance evidence. Historical source relationships persist if evidence becomes superseded/disputed or a direction becomes deprioritized.

Complete numeric user replies such as `8` are accepted as importance evidence only through the matching persisted importance-question link. A link to a different direction or an unlinked bare numeric response is rejected. Numeric detection is syntax validation only; no score cutoff is used. Natural-language/spontaneous significance is decided semantically, with original user evidence. Clarification/no_information messages cannot supply confirmation or deprioritization evidence.

Candidate creation and its importance question are coherent: a newly proposed unresolved candidate whose question fails validation, deduplication, or panel capacity is not persisted. A rejected direction cannot leave a dangling visible question. A failed grouping operation leaves otherwise valid evidence/contradiction admission intact and exposes eligible unorganized sources. Unsafe relation batches prevent dependent input updates. Failed provider calls retain the pending operation for explicit retry.

## Questions and collection semantics

Explicit retain/retire/add preserves existing IDs; unmentioned current open questions are conservatively retained. New unresolved verification takes priority. Retained questions consume panel capacity; new questions that do not fit are rejected. Retiring an obsolete question works without replacement. Capture with an empty new-question array commits successfully. Only newly displayed question text is appended to chat; retained questions and empty deltas do not generate repeated/empty assistant messages. Answering an importance question does not itself confirm significance. Answered cards may occupy remaining panel slots.

Astra receives soft guidance to prefer capture/importance confirmation after roughly 2–3 meaningful exchanges when sufficiently grounded, but one statement may suffice and more exchanges may be necessary. There are no thread counters, numeric importance thresholds, or keyword semantic rules.

Normal collection seeks at least three genuine distinct inputs. `sufficient_simple_problem` is an explicit Astra judgment, with a nonempty explanation, that 1–2 genuine inputs cover a simple problem and more probing would create filler. The backend checks that organized eligible inputs support this declared exception; it never chooses the status from counts. The same count can therefore remain `collecting` for a complex problem. No readiness percentage or Action Plan availability/UI is implemented.

The count is the current eligible canonical input count. `countFinal: false` plus `unorganizedSources` makes incomplete semantic organization visible; raw contradiction count never substitutes for distinctness.

## Migration and compatibility

Version 2 sessions migrate to version 3 preserving messages, interpretation decisions, questions/history, semantic identities/evidence, usage and pending retry operations. New collections start empty and collection status starts collecting. Existing current contradictions appear as eligible unorganized sources; the next normal Astra call can group them. Explored areas and assistant suggestions are never promoted. The prior unversioned tension migration remains intact.

Historical six-field facilitator results remain accepted to replay existing captured failures and preserve their prior panel semantics. Live requests require the expanded strict schema. This compatibility path is explicit; it is not a model fallback. Old frozen semantic hashes were retired, while mini/Astra request-parity, model routing, parameter compatibility, provider-error and actual-response-model tests remain.

## Diagnostics

The existing diagnostics toggle now exposes the block at the top of the workspace. It shows candidate IDs/statements/statuses/reasons, context and importance evidence, pending importance question IDs, canonical inputs and tagged source IDs, derived source eligibility/reasons, unorganized eligible sources, current distinct count and semantic collection status. Compact per-call events report proposals, persisted/updated directions, significance support, confirmation/deprioritization, input creation/reuse/attachment, eligible/lost sources, and question dispositions.

Browser reload preserves source records; the diagnostic explicitly reports eligibility awaiting backend validation until the next response. No customer-facing input collection section, final Action Plan screen or permanent event-sourcing system was added.

## Files changed in this task

Added:

- `src/lib/server/makemyproblem-v2/problemV2ActionPlanInputs.js`
- `tests/unit/problemV2ActionPlanInputs.test.ts`
- `tests/fixtures/problemV2ActionPlanSemantics.mjs`
- `docs/makemyproblem-v2-action-plan-inputs-validation.md`

Changed:

- `src/lib/server/makemyproblem-v2/problemV2Facilitator.js`
- `src/lib/server/makemyproblem-v2/problemV2Flow.js`
- `src/lib/server/makemyproblem-v2/problemV2Questions.js`
- `src/lib/server/makemyproblem-v2/problemV2Session.js`
- `src/makemyproblem-v2/types.ts`
- `src/makemyproblem-v2/ProblemV2Page.tsx`
- `src/makemyproblem-v2/ProblemV2Diagnostics.tsx`
- `src/makemyproblem-v2/README.md`
- `tests/unit/problemV2ExplorationClarification.test.ts`
- `tests/unit/problemV2ModelExperiment.test.ts`
- `tests/e2e/problemV2.spec.ts`
- `scripts/eval-problem-v2-semantics.mjs`

The evidence module, interpreter, clarification implementation, shared LLM transport, OpenAI request boundary and router were not changed. Existing workspace modifications outside this feature were preserved.

## Validation

- Action Plan input unit tests: 42 passed, using mocked provider output through real routing/admission/state application.
- Focused input/model/provider tests: 59 passed across 3 files.
- All V2 unit tests: 158 passed across 11 files.
- Full unit suite: 759 passed across 46 files.
- `npx tsc -b --pretty false`: passed.
- `npm run build`: passed. Existing missing Supabase build-time configuration and large-chunk warnings remain.
- `git diff --check` and additional whitespace checks for untracked feature files: passed.
- `node scripts/eval-problem-v2-semantics.mjs`: loaded 50 fixtures (30 existing, 20 new); `semanticVerdict: NOT_EVALUATED`, zero live calls.
- `npx playwright test tests/e2e/problemV2.spec.ts --workers=1`: blocked before tests started; sandbox denied binding `127.0.0.1:5173` with EPERM.
- `node scripts/eval-problem-v2-semantics.mjs --live --case=inputs-candidate-importance`: not run; OPENAI_API_KEY is not configured in this process. No live semantic success is claimed.

The additional browser test covers contextual anchors, pending confirmation diagnostics, numeric reply linkage, captured-input diagnostics and reload persistence with a mocked API. It has not executed here.

## First manual Astra session

Check direct and linked significance, neutral contextual anchors, “never considered it” versus actual importance, low/unknown answers, source fidelity, overlap with contradictions, semantic paraphrase reuse, unrelated retained questions, no empty assistant messages, and simple-versus-complex problems with the same 1–2 input count. Confirm actual facilitator model remains gpt-6-astra and interpreter remains gpt-4.1-mini.

Semantic judgments cannot be certified by mocked tests: especially deduplication before admission, importance transfer, shallow depth, and simple-problem sufficiency. There is no post-hoc merge repair if Astra incorrectly creates distinct records. Expanded output still uses the existing 3,000-token limit; watch real response truncation before considering any separately justified budget change. Browser layout and scrolling also need local verification because the browser suite could not start here.
