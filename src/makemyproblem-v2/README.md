# MakeMyProblem V2 — semantic contradictions and Action Plan inputs

Reference admission and resumable exploration rejection: [conversation continuity audit and fix](../../docs/makemyproblem-v2-conversation-continuity.md).

Captured V-Clamp reference conflict, question novelty and direction capture: [progress audit and fix](../../docs/makemyproblem-v2-vclamp-progress.md).

MakeMyProblem `/engine_2` uses `/api/problem_v2`. The V2 runtime has no legacy Engine 2 or TRIZ data imports. Action Plan input collection runs in the existing Astra facilitator call. No Action Plan generation, readiness score, technical classification or additional detector call is implemented.

## Flow and interpretation cards

Original user messages are stored first with backend UUIDs. The existing interpreter classifies substantive input, a request to explain a selected question, or no-information. Substantive summaries still receive Accept / Change / Reject cards; pending cards still block subsequent messages/facilitation. The final decision starts the existing facilitator. Empty summaries and no-information proceed directly to it. Clarification uses the existing clarification call instead.

This UX gate does not make confirmed summaries authoritative evidence. The facilitator receives the original messages with IDs, their kinds and explicit question-answer links, plus all interpretation decisions as separately labelled context. A clear original user statement may support a contradiction even when its summary was rejected or absent. Changed cards retain `editedByUser: true` and the original source ID; edited text is not a quotation or new message. If that edit supplies otherwise unavailable factual information, the facilitator asks for clarification in the conversation rather than treating the edited summary as original evidence.

All three V2 operations share an informal singular Polish address instruction (and direct English “you”). Quotations and collaborative first-person plural remain intact. Interpreter instructions explicitly preserve modality, negation, scope and conditions.

## Source references and admission

`SourceRef = { messageId: string, quote: string }`.

The quote must occur exactly once in the stored USER message. Unknown IDs, assistant sources, no-information/clarification messages, missing/empty/ambiguous quotes and extra offset fields are rejected. No fuzzy matching, whitespace normalization, keyword correction detection or exhaustive fact extraction is used. Quotes should isolate a statement but retain its qualifiers and context. Router whitespace normalization can cause a model quote not to match; this fails safely rather than silently assigning another span. Backend-computed positions are used only to check overlap: a narrower/wider quote cannot bypass a superseded/disputed source fragment. Disjoint statements in one message remain independently eligible.

The LLM judges entailment, actual incompatibility and correction intent. Exact quotation matching cannot prove any of these. Both sides need evidence and every case-specific premise of the explanation must be user-backed. An observed discrepancy, co-occurrence, imagined cost constraint or information inconsistency is not automatically a problem contradiction.

## Model response

The existing facilitator returns:

```text
contradictions: [{ sideA, sideB, reason, evidenceForSideA: SourceRef[], evidenceForSideB: SourceRef[] }]
supersessions: [{ oldSource: SourceRef, newSource: SourceRef }]
inconsistencies: [{ sources: SourceRef[], question }]
resolutions: [{ issueId, evidence: SourceRef[], explanation }]
questions: [{ text }] // 0–3 NEW questions, independent of contradiction admission
exploredAreas: string[] // up to ten, navigation memory, never evidence
```

Process corrections, then inconsistencies/resolutions, then contradiction admission. No separate LLM call. A validated supersession takes precedence over a proposed inconsistency using exactly the same source pair: the redundant issue and its identical verification question are dropped with diagnostics. Other invalid semantic relations are reported, roll back the relation batch and prevent admissions from that batch; unrelated valid questions remain usable. Candidate rejection includes the proposed object and reason. Structural output/provider failure commits no state; retry resumes the same operation. Individual question rejection does not prevent valid semantic admission. Required top-level fields must be arrays with the expected shape; malformed individual questions are rejected locally and diagnosed.

Correction intent must be explicit in meaning, replacement information supplied, and its target unambiguous. Different objects/versions/conditions can keep both values valid. The model decides these meanings; no correction phrase matching is used. A contradiction's reason must explain the supported relationship conservatively, without inferring why an inability exists. Additional causes/mechanisms/constraints/features/conditions/motivations/consequences require cited original user evidence. Reference validation proves provenance, not entailment.

## Questions in Phase 1.1

`Question = { id, text, status: 'open' | 'answered' | 'retired', createdAt, inconsistencyId?: string }`.

`currentQuestionIds` is the ordered selectable panel, at most three questions. When a successful facilitator result replaces it, previous unselected open questions become `retired`; answered questions remain answered. History is retained and supplied with statuses to the same facilitator call. `questionsOpen` counts only questions with both current membership and open status. Existing Phase 1 snapshots retire noncurrent open questions on API read and browser load. Explicit substantive/no-information replies mark the linked question answered; clarification requests leave it open. Answering does not resolve an information inconsistency.

Within the existing call, the model must generate, compare semantically against current/history/answered/explored threads, reject repetition, replace on a useful different thread, then compare again. Normal exploration requires distinct useful threads within the panel, without fixed topic categories. One or two good questions are preferable to three repetitive/filler questions. Explicit focused requests can deepen one thread with new detail. These semantic rules remain probabilistic. Backend protection only rejects exact text duplicates (ignoring outer whitespace) against history and the selected panel; no string similarity, embeddings or keyword lists. If there is no genuinely new useful question, the model should return questions: []. Existing current questions are already offered and must not be regenerated. Empty or wholly rejected question deltas succeed, commit otherwise valid semantic updates, preserve the existing panel/statuses, clear the pending operation, and append no empty/repeated assistant message. No automatic extra model call is made. A panel is replaced only when an admitted new question (including necessary verification) exists; already open verification links can be retained without retiring unrelated current exploration.

Admitted unresolved verification gets panel priority even if omitted from the model's questions array. Newly admitted issues come first, then existing unasked/open verifications, then optional exploration, within the three-slot limit. An existing current/open verification retains its question ID. Already answered/retired verification is not automatically reopened; unresolved issues also remain visible in the existing sidebar. With more than three pending issues, remaining unasked issues stay in semantic state/sidebar and are eligible on subsequent turns. Optional `inconsistencyId` links the question to its issue for diagnostics, without tying exploration to contradictions. Rendering follows current ID order. No interpretation-card redesign.

## Evidence records (introduced in session version 2)

The existing session adds/replaces semantic state with:

```text
schemaVersion: 2
migrationNotice: null | 'UNSUPPORTED_TENSIONS_RESET'
contradictions: [{ id, sideA, sideB, reason, evidenceForSideA, evidenceForSideB, createdAt, current }]
supersessions: [{ id, oldSource, newSource, createdAt }]
inconsistencies: [{ id, sources, question, createdAt,
  resolution: null | { evidence, explanation, createdAt } }]
```

User messages additionally retain the interpreter's `kind`; edited summaries retain `editedByUser`. Messages, questions, interpretations, usage, current question IDs and resumable operation retain their existing roles. References are revalidated when the API reads a session. Sessions remain browser-owned snapshots, not a server-authoritative database.

Corrections cite a later user statement and target only the corrected fragment. Inconsistencies persist separately from contradictions. `question.status = answered` never resolves one. Resolution needs later substantive user evidence and an explicit semantic resolution proposal; selecting a value should also supersede the invalid statement. An “I don't know” classified as no-information cannot resolve an issue even if the facilitator proposes it as resolution evidence.

Contradictions accumulate with backend IDs and admission timestamps. Exact duplicate proposals (same sides, explanation and evidence sets) reuse the stored record. No semantic clustering/deduplication is attempted. The prompt requests only new contradictions and receives existing records, without requiring historical revalidation.

`current` is derived on API reads/responses: all evidence must be neither superseded nor part of an unresolved inconsistency. It is never trusted from an incoming snapshot. Historical records retain their original evidence and IDs when non-current. This is correction/dispute-driven evidence eligibility, **not** proof that every historical relationship remains true under arbitrary later context.

## Existing browser sessions

Keep the existing browser key `makemyproblem.v2.session.v1` so conversation is not lost. On the first API read of an unversioned session, retain original conversation, interpretation decisions, questions/links, usage and resumable operation. Explicitly discard unsupported old `tensions`, `tensionHistory`, and old model exploration memory. They are never promoted to evidence-backed contradictions. Set version 2 and a visible migration notice; the UI also hides old hypotheses before that first API request. Unknown explicit versions fail rather than silently migrate.

## Diagnostics and validation

Facilitator timeout recovery is documented in [facilitator resilience](../../docs/makemyproblem-v2-facilitator-resilience.md): Astra gets one mini fallback only on timeout, within a shared time budget. Attempts share the unchanged semantic contract and commit through the existing flow once. Transport, structure and semantic admission have separate diagnostic statuses; both attempts retain their usage records, including unavailable costs.

Existing diagnostics expose raw proposed candidates, admitted IDs/count, rejections/reasons, malformed relation errors and complete semantic state. Each contradiction includes per-reference eligibility reasons (`superseded:<id>` / `disputed:<id>`), source excerpts, identity and admission time. Supersessions and unresolved/resolved inconsistencies are inspectable even after browser reload. Question validation is independent; a rejected contradiction never removes a question because of a missing association.

Phase 1.1 adds current/history statuses, surfaced verification question/issue IDs, ignored same-pair inconsistencies and exact duplicate/panel-priority rejection reasons. Internal semantic candidate comparisons are not returned by the existing model schema, so diagnostics do not claim to expose or certify them.

Relevant checks:

```sh
npx vitest run tests/unit/problemV2*.test.ts
npm run test:unit
npx tsc -b --pretty false
npm run build
npx playwright test tests/e2e/problemV2.spec.ts --workers=1
node scripts/eval-problem-v2-semantics.mjs
node scripts/eval-problem-v2-semantics.mjs --live
```

The eval script follows the existing repository offline/`--live` script convention. Fixtures include positive/negative paraphrases for conflict/discrepancy, invented sides, corrections, unexplained values and modality. Live mode requires `OPENAI_API_KEY`; emitted semantic verdicts require review. Mocked tests and structurally valid provider output are never reported as proof of semantic reliability.

See [Phase 1.1 validation](../../docs/makemyproblem-v2-phase1.1-validation.md) for the failure trace, exact changed files, checks and seven-turn manual scenario.

See [captured runtime repair](../../docs/debug/problem-v2-runtime-repair.md) for the real Phase 1.1 duplicate-only failure, its regression fixture, and validation of independent question application.

## Action Plan inputs — session version 3

Two persistent collections hold candidate directions and distinct work targets:

- `actionPlanDirections`: `{ id, statement, contextEvidence, importanceEvidence, status, decisionReason, createdAt }`; status is `candidate | confirmed | deprioritized`.
- `actionPlanInputs`: `{ id, statement, sources: [{ kind, sourceId }], createdAt }`; source kinds are `contradiction | confirmed_direction`.
- `inputCollection`: `{ status: collecting | sufficient_simple_problem, reason: string | null }`.

Statements are facilitator synthesis, never user quotations. Evidence uses the unchanged original-user SourceRef validator. Current contradictions qualify automatically without importance confirmation. Input eligibility is derived from at least one eligible source; contradiction evidence/currentness is never copied. Confirmed direction sources require confirmed status and eligible context/importance evidence. Historical source links are retained when a source becomes ineligible.

Astra decides significance and distinctness. It creates a new canonical input only for a distinct work target, otherwise attaches support using the existing input ID and statement. A source can belong to only one input. Exact replay identity is guarded structurally; the backend does not cluster paraphrases. There is no post-hoc input merging lifecycle.

Live structured output additionally requires `actionPlan: { directions, inputs, collection }` and `questionDisposition: { retain, retire }`. Direction proposals use `directionId: null` for new records or an existing ID for updates. Input proposals use `inputId: null` or an existing ID. Source proposals specify `{ kind, sourceId, proposalIndex }`: exactly one of sourceId/index is non-null. Proposal indices refer to this response's contradictions or direction proposals. Backend UUIDs are resolved after validation. Existing statements cannot be silently retargeted to another scope.

Question proposals now include nullable `importanceConfirmation`. For an importance question it contains `{ directionId, directionIndex, anchor1, anchor10 }`; exactly one direction ID/index is non-null. Persisted metadata contains only `{ directionId, anchor1, anchor10 }`. The question stem and both anchors are rendered once into stored text, so UI, interpreter, clarification and facilitator all see the complete scale. Numeric and natural-language answers use normal linked messages and existing interpretation cards. A complete numeric reply such as `8` requires the matching importance-question link to be importance evidence. It is never assigned by guessing or compared with a significance threshold.

New unresolved candidates survive only when their linked importance question survives admission. Invalid direction/question/input proposals are reported locally; valid independent contradiction admission remains. Relation-batch errors also prevent dependent direction/input admission. Confirmed sources may remain unorganized if grouping fails; diagnostics show this instead of inventing a count.

Expanded question disposition retains unmentioned current open questions conservatively; explicit retire works without replacement. Unresolved verification has priority. Retained IDs are reused, and only new question text is appended to chat. Answered cards can remain in unused panel slots. New questions that do not fit are rejected, rather than silently replacing retained questions. Six-field historical facilitator output remains accepted for captured replay compatibility, retaining its old panel semantics; live requests use the expanded strict schema.

Collection status is an explicit semantic judgment. Normally seek at least three distinct useful inputs. `sufficient_simple_problem` requires a reason and 1–2 organized eligible inputs, and means further probing would likely create filler. Backend checks this judgment's structural prerequisites but never infers simplicity. No Action Plan is enabled. Approximately 2–3 Q&A is soft facilitator guidance only; one turn or more than three can be appropriate.

Version 2 snapshots migrate to version 3 preserving evidence, IDs, questions, interpretation decisions, usage and retries. New collections start empty; current contradictions appear as eligible unorganized sources for the next normal facilitator call. Explored areas and historical assistant suggestions are not promoted. Existing unversioned tension migration is preserved.

The existing diagnostics toggle opens diagnostics at the top of the V2 workspace. It shows candidates, evidence, pending importance questions, canonical inputs, derived source eligibility, organization completeness, collection status, and compact per-call decisions. After browser reload, source eligibility is explicitly unverified until the next backend response. No customer-facing input panel or Action Plan screen is added.

Validation and manual checks: [Action Plan input validation](../../docs/makemyproblem-v2-action-plan-inputs-validation.md).
