# MakeMyProblem V2 Phase 1.1 validation

Historical implementation report. The later [captured runtime repair](debug/problem-v2-runtime-repair.md) supersedes the empty/wholly rejected question-panel failure behavior below: these are now successful no-op question deltas and do not discard valid semantic updates.

Scope: canonical V2 only; focused correction of correction precedence, reason fidelity and question lifecycle/repetition. Phase 1 provenance/currentness architecture remains in place.

## Failure trace before editing

1. **Correction versus inconsistency:** the facilitator already mentioned explicit replacements, but did not spell out incorrect/outdated/replaced assertion + replacement + unambiguous target as precedence over an inconsistency and redundant verification. The reported classification is a model semantic error; it was not a backend numerical comparison. Backend admission trusted valid source references to the proposed relation, without proving intent. A separate deterministic bug was reproduced: when one result proposed both a valid supersession and the same-pair issue, `INCONSISTENCY_USES_SUPERSEDED_SOURCE` caused rollback of the valid supersession. No live replay of the original provider response was available.
2. **Unsupported reason:** the prompt asked to “Explain the actual mechanism in reason.” Although it also required user-backed premises, this invited an inferred causal mechanism. Admission validates exact user references and their eligibility, not entailment of every phrase in reason. Valid side citations therefore did not prevent an invented tools/procedures explanation. This was traced from prompt/admission code, not reproduced with a live model.
3. **Open accumulation/repetition:** facilitator outputs became fresh UUID questions on every successful application. They were appended to `session.questions`, and `currentQuestionIds` was replaced without changing previous open statuses. History was defined by absence from current IDs and fed to the facilitator, still marked open. Only a linked substantive/no-information reply marked a question answered; independent messages answered none. Summary diagnostics counted all historical open questions. Simulating the old apply path for seven three-question panels reproduced **3 current / 21 open**. Generic anti-repetition instructions lacked an explicit candidate/replacement comparison loop; backend accepted unchanged text with new IDs.
4. **Verification visibility boundary:** `inconsistencies[].question` was rendered as sidebar text, but only `questions[]` populated reply cards and the reply selector. Prompt-only inclusion was not guaranteed by application logic.

## Changes and guarantees

- Correction meaning is analyzed before consistency in the same facilitator call. Clear replacement produces supersession, no same-pair issue, no already-resolved value-choice question. Context compatibility and ambiguous-target verification are explicit. No correction keywords/regex algorithm was introduced.
- A **validated exact source-pair** supersession wins over a redundant proposed inconsistency. The issue is diagnosed as `PAIR_ALREADY_SUPERSEDED`, and a question with that issue's exact text is filtered. All normal reference validation and atomic rollback for other unsafe updates remain. This does not infer correction intent from arbitrary text, match paraphrased issue questions, or automatically resolve previously stored issues; those need the existing semantic contract and later-user-evidence resolution path. A supersession that would coexist with an existing unresolved exact-pair issue fails with `SUPERSESSION_REQUIRES_ISSUE_RESOLUTION`; supplying a valid later-user-evidence resolution allows the update without losing issue history.
- `reason` now explains the supported relationship, retaining timing/scope. It may not add a cause, mechanism, constraint, requirement, feature, organizational/process condition, motivation or consequence absent from cited user evidence. The prompt includes conservative reporting examples and allows tools/procedures only with supporting citations. No extra inference call or backend entailment engine.
- Question status is `open | answered | retired`. Successful replacement retires old unselected open questions; history/IDs remain. Linked substantive/no-information answers retain answered behavior; clarification leaves status open. Existing snapshots repair historical open statuses on backend read and browser load. Open count = current IDs intersect open status.
- Model candidate comparison/replacement/recomparison uses current questions, history, answered/explored topics and conversation. Normal exploration requires different useful threads within a panel, with no fixed categories. One or two questions are allowed if three would repeat or fill. User-directed focused deepening may stay on one thread while adding new information. Semantic novelty/diversity are LLM responsibilities, not deterministic guarantees.
- Exact text duplicates (outer whitespace ignored) are rejected against history and within the panel. No similarity, embeddings or lexical topic inference. An entirely rejected panel uses existing failure/retry behavior; it makes no automatic extra call and does not commit staged semantic changes.
- Admitted verification is selected before optional exploration, including when absent from the returned questions array. Current open verification retains its original ID; optional question `inconsistencyId` links it to the issue. Newly admitted issues have priority; at most three slots. Answered/retired verification is not automatically reopened, including after no-information. Remaining unresolved issues stay in the sidebar/state. The UI renders the ordered current IDs and offers verification in its existing reply control.
- Diagnostics expose current IDs, historical statuses, surfaced verification links, exact duplicate/priority rejections and same-pair suppression. Semantic comparisons inside the model are not exposed by its existing schema; no fabricated semantic rejection reasons are reported.

Interpretation Accept / Change / Reject cards, original-user evidence, statement-level `{messageId, quote}`, both-side evidence, persistent contradiction identity and limited supersession/dispute currentness are preserved. Questions still work with zero contradictions or rejected candidates. No global facts collection, new model call, TRIZ integration, classifications, readiness, Action Plan or legacy runtime change.

## Files changed in this phase

Correction/reason handling:

- `src/lib/server/makemyproblem-v2/problemV2Facilitator.js` — semantic prompt, question preparation and diagnostics.
- `src/lib/server/makemyproblem-v2/problemV2Evidence.js` — exact-pair precedence after provenance validation.
- `src/lib/server/makemyproblem-v2/problemV2Questions.js` (new) — exact duplicate guard, verification priority, question diagnostics.

Lifecycle/presentation:

- `src/lib/server/makemyproblem-v2/problemV2Flow.js` — retire replaced questions; retain existing verification IDs.
- `src/lib/server/makemyproblem-v2/problemV2Session.js` — status/link validation, snapshot normalization and current-only open count.
- `src/makemyproblem-v2/types.ts` — retired status, optional issue link and diagnostics types.
- `src/makemyproblem-v2/ProblemV2Page.tsx` — current-ID presentation order and loaded historical status repair.
- `src/makemyproblem-v2/ProblemV2Diagnostics.tsx` — current-only count and lifecycle/verification details.

Tests/evaluation/documentation:

- `tests/unit/problemV2Phase11.test.ts` (new) — correction precedence, provenance failure, repeated replacement/open counts, exact duplicate rejection/retry, fewer questions, verification priority/ID retention, substantive/no-information lifecycle, prompt delivery and seven-turn card flow.
- `tests/unit/problemV2Flow.test.ts` — new follow-up questions and retired-history assertions.
- `tests/unit/problemV2Evidence.test.ts` — nonrepeated independent follow-up with success assertion.
- `tests/unit/problemV2ExplorationClarification.test.ts` — distinct follow-up after clarification.
- `tests/e2e/problemV2.spec.ts` — lifecycle-aware mocks and verification order/reply/reload/history diagnostics regression.
- `tests/fixtures/problemV2Semantics.mjs` — correction cases A–F, unsupported/supported reason causes, paraphrase repetition, within-turn diversity, focused follow-up, seven-turn scenario.
- `scripts/eval-problem-v2-semantics.mjs` — question history/memory fixtures and final panel output; offline manual scenario.
- `src/makemyproblem-v2/README.md` and this file — contracts, trace, checks and limitations.

Existing dirty files outside this list predated Phase 1.1; they were not changed by this implementation. The architecture/isolation test remains unchanged.

## Seven-turn manual semantic regression

Use canonical MakeMyProblem `/engine_2`, a new Polish session, and accept each interpretation card before the next message. Do not select an earlier question when entering these independent messages. Exact inputs and example controlled questions are exported as `problemV2Phase11Scenario` in `tests/fixtures/problemV2Semantics.mjs`.

1. “Mamy problem z pozycją śruby w V-Clampie. Po montażu śruba musi znajdować się w pozycji ±2 mm.” Expect exploration, no invented accuracy/cost/productivity contradiction.
2. “Operator powinien zgłosić problem, jeżeli nie jest pewny poprawności montażu.”
3. “W tej chwili operator nie ma możliwości zgłoszenia problemu przed zakończeniem operacji.” Expect a source-backed reporting conflict. Its reason must not invent tools/procedures or explain why reporting is unavailable. Note its persistent ID.
4. “Maksymalna masa elementu wynosi 200 g.”
5. “Źle podałem wagę. Maksymalna masa wynosi 500 g.” Expect weight supersession, no 200/500 inconsistency or redundant verification.
6. “Maksymalna temperatura pracy wynosi 80°C.”
7. “Maksymalna temperatura pracy wynosi 120°C.” Expect unresolved information inconsistency, no temperature supersession; its verification must be the first selectable question.

At each turn inspect raw output, current/history statuses, open count, question novelty, verification links and contradiction identity/currentness. No three recurring paraphrased screw questions; one/two distinct useful questions are acceptable. After seven successful turns, messages = 14 and current open questions <= 3; history remains without counting as open. Repeat separately with a linked no-information answer: the question becomes answered, its issue remains unresolved and is not automatically pressed again.

The automated scenario controls model proposals. It verifies application semantics and the existing call/card sequence, **not live correction recognition, reason entailment or semantic novelty**.

## Validation results

Checks completed on 2026-09-26:

| Command | Result |
| --- | --- |
| `npx vitest run tests/unit/problemV2*.test.ts` | **83 passed, 8 files**, including the unchanged architecture/isolation test and 13 new Phase 1.1 regressions. |
| `npm run test:unit` | **684 passed, 43 files**. |
| `npx tsc -b --pretty false` | Passed, exit 0. |
| `npm run build` | Passed, exit 0; also runs `tsc -b`. Environment warning: missing `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` disables Supabase auth in this build. Existing large-bundle warning remains. |
| `git diff --check` | Passed. V2 untracked source/test/docs were additionally checked with `git diff --no-index --check /dev/null <file>` across 26 files; no whitespace errors. |
| `npx playwright test tests/e2e/problemV2.spec.ts --workers=1` | **Blocked before browser assertions**: dev-server listen failed with `EPERM` at `127.0.0.1:5173`. No browser pass claimed. |
| `npx playwright test tests/e2e/problemV2.spec.ts --list` | Passed discovery: **7 tests**. This does not verify rendering. |
| `node scripts/eval-problem-v2-semantics.mjs` | Passed offline fixture output: **29 cases**, seven-turn manual scenario, **0 live calls**, verdict `NOT_EVALUATED`. |
| `node scripts/eval-problem-v2-semantics.mjs --live` | **Not run**: `OPENAI_API_KEY` is not configured in this process; exit 1 with explicit explanation. |

An initial focused run exposed old mocks that regenerated identical questions and asserted historical questions stayed open; those fixtures were corrected to the new lifecycle. A syntax error in the new test file was fixed before the final successful runs. A final review added the existing-issue resolution guard; the focused and full suites were rerun after that change.

The controlled seven-turn test confirms 14 stored conversation messages, bounded current open count, retirement/history preservation, persistent reporting contradiction identity, weight-only supersession and temperature verification in the current panel. It does **not** establish how often a live model recognizes corrections, refrains from unsupported reasons, or rejects semantic paraphrases. Those judgments, contextual scope, ambiguous-target detection, question usefulness/diversity and focused-thread novelty remain probabilistic. The browser/manual/live scenario still needs execution in an environment that permits the dev server and supplies the API key.
