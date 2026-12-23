import { useState } from 'react'
import type { ProblemV2Diagnostics as Diagnostics, ProblemV2Session } from './types'

export function ProblemV2Diagnostics({ session, diagnostics, onClear, pl }: {
  session: ProblemV2Session | null; diagnostics: Diagnostics | null; onClear: () => void; pl: boolean
}) {
  const [notice, setNotice] = useState('')
  const summary = {
    sessionId: session?.id || null, messages: session?.messages.length || 0,
    confirmedInterpretations: session?.interpretations.filter((item) => item.status === 'confirmed').length || 0,
    pendingInterpretations: session?.interpretations.filter((item) => item.status === 'pending').length || 0,
    questionsOpen: session?.questions.filter((item) => item.status === 'open' && session.currentQuestionIds.includes(item.id)).length || 0,
    questionsAnswered: session?.questions.filter((item) => item.status === 'answered').length || 0,
    contradictions: session?.contradictions?.length || 0,
    currentContradictions: session?.contradictions?.filter((item) => item.current).length || 0,
    exploredAreasCount: session?.exploredAreas?.length || 0,
  }
  const actionPlan = diagnostics?.actionPlan
  const directions = actionPlan?.directions || session?.actionPlanDirections || []
  const call = diagnostics?.facilitatorCall
  const clarificationContext = diagnostics?.clarificationCall?.context as { conversation?: unknown[] } | undefined
  const callSummary = call ? {
    operation: call.operation, model: call.model, requestedModel: call.requestedModel, responseModel: call.responseModel,
    inputTokens: call.inputTokens, cachedInputTokens: call.cachedInputTokens, cacheWriteTokens: call.cacheWriteTokens, outputTokens: call.outputTokens,
    totalTokens: call.totalTokens, reasoningTokens: call.reasoningTokens, estimatedCostUsd: call.estimatedCostUsd, pricingStatus: call.pricingStatus, pricingReason: call.pricingReason,
    latencyMs: call.latencyMs, success: call.success, error: call.error,
    primaryModel: call.primaryModel, resultModel: call.resultModel, attemptCount: call.attemptCount,
    fallbackReason: call.fallbackReason, fallbackSkippedReason: call.fallbackSkippedReason,
    operationLatencyMs: call.operationLatencyMs, budget: call.budget,
    finishReason: call.finishReason, transportStatus: call.transportStatus,
    transportError: call.transportError, validation: call.validation, providerError: call.providerError,
    attempts: call.attempts,
  } : null
  const compact = {
    actionPlan: actionPlan || { directions: session?.actionPlanDirections || [], inputs: session?.actionPlanInputs || [], inputCollection: session?.inputCollection, eligibility: 'AWAITING_SERVER_VALIDATION' },
    semanticPath: 'makemyproblem_v2', legacySemanticFunctionsCalled: diagnostics?.legacySemanticFunctionsCalled || [],
    problemInsights: diagnostics?.problemInsights || session?.problemInsights || [], aiUsage: session?.aiUsage,
    session: summary, facilitatorCall: callSummary, backendResult: diagnostics?.backendResult || null,
    interpreterKind: diagnostics?.interpreterKind || null,
    questionState: diagnostics?.questionState || { currentQuestionIds: session?.currentQuestionIds || [], questions: session?.questions.map(({ id, status, inconsistencyId }) => ({ id, status, inconsistencyId })) || [], surfacedVerifications: session?.questions.filter((item) => item.status === 'open' && session.currentQuestionIds.includes(item.id) && item.inconsistencyId).map(({ id, inconsistencyId }) => ({ questionId: id, inconsistencyId })) || [] },
    semanticState: diagnostics?.semanticState || { contradictions: session?.contradictions || [], supersessions: session?.supersessions || [], inconsistencies: session?.inconsistencies || [] },
    exploredAreas: session?.exploredAreas || [],
    facilitatorModel: call?.model || null,
    clarificationContextMessageCount: clarificationContext?.conversation?.length || 0,
    clarificationCall: diagnostics?.clarificationCall ? {
      operation: diagnostics.clarificationCall.operation, model: diagnostics.clarificationCall.model,
      inputTokens: diagnostics.clarificationCall.inputTokens, outputTokens: diagnostics.clarificationCall.outputTokens,
      latencyMs: diagnostics.clarificationCall.latencyMs, success: diagnostics.clarificationCall.success, error: diagnostics.clarificationCall.error,
    } : null,
  }
  const copy = async (full: boolean) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(full ? { ...diagnostics, ...compact, facilitatorCall: call, interpreterCall: diagnostics?.interpreterCall, clarificationCall: diagnostics?.clarificationCall } : compact, null, 2))
      setNotice(pl ? 'Skopiowano.' : 'Copied.')
    } catch { setNotice(pl ? 'Nie udało się skopiować.' : 'Copy failed.') }
  }
  return <section className="pv2-diagnostics" aria-label={pl ? 'Diagnostyka V2' : 'V2 diagnostics'}>
    <div className="pv2-header-actions">
      <button type="button" onClick={() => void copy(true)}>{pl ? 'Kopiuj diagnostykę' : 'Copy diagnostics'}</button>
      <button type="button" onClick={() => void copy(false)}>{pl ? 'Kopiuj diagnostykę skróconą' : 'Copy compact diagnostics'}</button>
      <button type="button" onClick={() => { onClear(); setNotice('') }}>{pl ? 'Wyczyść diagnostykę' : 'Clear diagnostics'}</button>
    </div>
    <p role="status">{notice}</p>
    <pre>semanticPath=makemyproblem_v2{'\n'}legacySemanticFunctionsCalled={JSON.stringify(compact.legacySemanticFunctionsCalled)}</pre>
    <section aria-label="Action Plan input diagnostics" data-testid="pv2-action-plan-diagnostics">
      <h3>ACTION PLAN INPUTS</h3>
      <p>{pl ? 'Aktualne różne aspekty' : 'Current distinct eligible inputs'}: {actionPlan?.currentDistinctInputCount ?? '—'}
        {actionPlan && !actionPlan.countFinal && (pl ? ' — grupowanie nieukończone' : ' — organization pending')}</p>
      <p>{session?.inputCollection?.status || 'collecting'}{session?.inputCollection?.reason && `: ${session.inputCollection.reason}`}</p>
      {!actionPlan && <p>{pl ? 'Aktualność źródeł będzie sprawdzona przy następnej operacji.' : 'Source eligibility awaits the next server operation.'}</p>}
      {Boolean(actionPlan?.unorganizedSources.length) && <p>Eligible unorganized sources: {actionPlan?.unorganizedSources.map((source) => `${source.kind}:${source.sourceId}`).join(', ')}</p>}
      <h4>CANDIDATE DIRECTIONS</h4>
      {directions.map((direction) => <article key={direction.id}>
        <p><strong>{direction.statement}</strong> · {direction.status} · {direction.id}</p>
        {direction.decisionReason && <p>{direction.decisionReason}</p>}
        <p>Context: {direction.contextEvidence.map((ref) => `${ref.messageId}: “${ref.quote}”`).join(' · ')}</p>
        <p>Importance: {direction.importanceEvidence.map((ref) => `${ref.messageId}: “${ref.quote}”`).join(' · ') || '—'}</p>
        {session?.questions.filter((q) => q.status === 'open' && session.currentQuestionIds.includes(q.id) && q.importanceConfirmation?.directionId === direction.id).map((q) => <p key={q.id}>Pending importance: {q.id}</p>)}
      </article>)}
      <h4>ACTION PLAN INPUTS</h4>
      {(session?.actionPlanInputs || []).map((input) => {
        const derived = actionPlan?.inputs.find(({ id }) => id === input.id)
        return <article key={input.id}><p><strong>{input.statement}</strong> · {input.id} · {derived ? (derived.current ? 'current' : 'ineligible') : 'unverified'}</p>
          {input.sources.map((source) => {
            const eligibility = derived?.sources.find((s) => s.kind === source.kind && s.sourceId === source.sourceId)
            return <p key={`${source.kind}:${source.sourceId}`}>{source.kind}: {source.sourceId}{eligibility && !eligibility.eligible ? ` — ${eligibility.reasons.join(', ')}` : ''}</p>
          })}
        </article>
      })}
      <details><summary>Input decisions / question dispositions</summary><pre>{JSON.stringify({ ...diagnostics?.backendResult?.actionPlan, questions: diagnostics?.backendResult?.questionDispositions }, null, 2)}</pre></details>
    </section>
    <section aria-label="Problem Insights" data-testid="pv2-insight-diagnostics">
      <h3>Problem Insights</h3>
      <p>{pl ? 'Synteza / wnioskowanie modelu. Cytaty wskazują wypowiedzi użytkownika; supported nie oznacza udowodnienia hipotezy.' : 'Model synthesis / inference. Quotes reference user statements; supported does not mean a hypothesis is proven.'}</p>
      {(session?.problemInsights || []).map((insight) => <article key={insight.id}>
        <p><strong>{insight.statement}</strong> · {insight.type} · {insight.status} · {insight.id}</p>
        <p>Evidence: {insight.evidence.map((ref) => `${ref.messageId}: “${ref.quote}”`).join(' · ')}</p>
        <p>Evidence current: {String(diagnostics?.problemInsights?.find(({ id }) => id === insight.id)?.evidenceCurrent ?? 'unverified')}</p>
        {session?.questions.filter((q) => q.testsInsightId === insight.id).map((q) => <p key={q.id}>Test: {q.id} · {q.status} · {q.text}</p>)}
      </article>)}
      <h3>Facilitation decision</h3>
      {diagnostics?.backendResult?.facilitationDecision
        ? <p>{diagnostics.backendResult.facilitationDecision.activity}: {diagnostics.backendResult.facilitationDecision.reason}</p>
        : <p>{pl ? 'Brak jawnej decyzji w ostatnim output.' : 'No explicit decision in the last output.'}</p>}
      <p>sufficient_for_plan: {String(session?.inputCollection?.status === 'sufficient_for_plan')} · {session?.inputCollection?.reason || '—'}</p>
      <details><summary>Insight admission</summary><pre>{JSON.stringify(diagnostics?.backendResult?.problemInsights || null, null, 2)}</pre></details>
    </section>
    <details><summary>Per-call usage / pricing audit</summary><pre>{JSON.stringify(session?.aiUsage || null, null, 2)}</pre></details>
    <h3>Session</h3><pre>{JSON.stringify(summary, null, 2)}</pre>
    <h3>Current facilitator call</h3><pre>{JSON.stringify(callSummary, null, 2)}</pre>
    {call?.attempts && <section aria-label={pl ? 'Próby facylitacji' : 'Facilitation attempts'}>
      <p>{pl ? 'Model podstawowy' : 'Primary model'}: {call.primaryModel} · {pl ? 'Model wyniku' : 'Result model'}: {call.resultModel || '—'}</p>
      <p>{pl ? 'Liczba prób' : 'Attempt count'}: {call.attemptCount} · Fallback: {call.fallbackReason || '—'}</p>
      {call.attempts.map((attempt) => <article className="pv2-card" key={attempt.attempt}>
        <p>{attempt.attempt}. {attempt.requestedModel} → {attempt.responseModel || '—'} · {attempt.latencyMs} ms · {attempt.error || 'OK'}</p>
        <p>Transport: {attempt.transportStatus} · {pl ? 'Struktura' : 'Structure'}: {attempt.validation?.structure} · {pl ? 'Semantyka' : 'Semantics'}: {attempt.validation?.semantic}</p>
        <p>finish_reason: {attempt.finishReason || '—'} · input: {attempt.inputTokens ?? '—'} · output: {attempt.outputTokens ?? '—'} · reasoning: {attempt.reasoningTokens ?? '—'}</p>
        <p>{pl ? 'Szacowany koszt' : 'Estimated cost'}: {attempt.estimatedCostUsd == null ? (pl ? 'niedostępny' : 'unavailable') : `~$${attempt.estimatedCostUsd.toFixed(6)}`}</p>
      </article>)}
    </section>}
    <details><summary>Context sent to LLM</summary><pre>{JSON.stringify(call?.context ?? null, null, 2)}</pre></details>
    <details><summary>Raw LLM output</summary><pre>{call?.rawOutput ?? '—'}</pre></details>
    <details><summary>Contradiction evidence and currentness</summary><pre>{JSON.stringify(compact.semanticState, null, 2)}</pre></details>
    <details><summary>Question lifecycle and verification</summary><pre>{JSON.stringify(compact.questionState, null, 2)}</pre></details>
    <h3>Backend result</h3><pre>{JSON.stringify(compact.backendResult, null, 2)}</pre>
    <details><summary>Interpretation call</summary><pre>{JSON.stringify(diagnostics?.interpreterCall ?? null, null, 2)}</pre></details>
    <pre>interpreterKind={compact.interpreterKind ?? '—'}</pre>
    <pre>{JSON.stringify({ exploredAreas: compact.exploredAreas, exploredAreasCount: summary.exploredAreasCount,
      clarificationContextMessageCount: compact.clarificationContextMessageCount, facilitatorModel: compact.facilitatorModel }, null, 2)}</pre>
    <details><summary>clarificationCall</summary><pre>{JSON.stringify(diagnostics?.clarificationCall ?? null, null, 2)}</pre></details>
  </section>
}
