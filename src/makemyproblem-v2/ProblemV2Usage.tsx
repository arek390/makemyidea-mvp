import type { ProblemV2Usage as Usage } from './types'

export function ProblemV2Usage({ usage, pl }: { usage?: Usage; pl: boolean }) {
  const n = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString(pl ? 'pl-PL' : 'en-US')
  const partial = Boolean(usage?.unpricedCalls || usage?.legacyUsage || (usage?.totalTokens && !usage.calls))
  const priced = !usage?.calls?.length || usage.calls.some((call) => call.estimatedCostUsd !== null) || Boolean(usage.legacyUsage?.totalCostUsd)
  return <details className="pv2-usage" aria-label="AI usage">
    <summary>{n(usage?.totalTokens || 0)} {pl ? 'tokenów' : 'tokens'} · {priced ? `~$${(usage?.totalCostUsd || 0).toFixed(4)}` : (pl ? 'koszt niedostępny' : 'cost unavailable')}
      {partial && <span> · {pl ? 'niepełny koszt' : 'partial cost'}</span>}
    </summary>
    <p>{pl ? 'Szacowany koszt API' : 'Estimated API cost'} (USD){partial && (pl ? ' — suma dostępnych wycen' : ' — priced subtotal')}</p>
    <dl>
      <dt>Input</dt><dd>{n(usage?.inputTokens)}</dd>
      <dt>Cached input</dt><dd>{n(usage?.cachedInputTokens)}</dd>
      <dt>Cache writes</dt><dd>{n(usage?.cacheWriteTokens)}</dd>
      <dt>Output</dt><dd>{n(usage?.outputTokens)}</dd>
      <dt>Reasoning (included in output)</dt><dd>{n(usage?.reasoningTokens)}</dd>
      <dt>Total tokens</dt><dd>{n(usage?.totalTokens)}</dd>
      <dt>Estimated cost</dt><dd>{priced ? `~$${(usage?.totalCostUsd || 0).toFixed(4)}` : '—'}</dd>
    </dl>
    {usage?.byModel?.map((group) => <p key={group.model || 'unknown'}>
      <strong>{group.model || 'unknown'}</strong> · calls: {group.calls} · tokens: {n(group.totalTokens)} · {pl ? 'wyceniona część' : 'priced subtotal'}: {group.unpricedCalls === group.calls ? '—' : `~$${group.estimatedCostUsd.toFixed(4)}`}
      {group.unpricedCalls > 0 && ` · unavailable: ${group.unpricedCalls}`}
    </p>)}
    {partial && <p>{pl ? 'Brakujące wyceny:' : 'Unavailable estimates:'}</p>}
    {usage?.calls?.filter((call) => call.estimatedCostUsd === null).map((call) => <p key={call.id}>
      {call.operation} · {call.model || 'unknown'} · {call.id}: {call.pricingReason || 'MISSING_PRICING_DIAGNOSTIC'}<br />
      input={n(call.inputTokens)}, cached={n(call.cachedInputTokens)}, writes={n(call.cacheWriteTokens)}, output={n(call.outputTokens)}, total={n(call.totalTokens)}
    </p>)}
    {(usage?.legacyUsage || (usage?.totalTokens && !usage.calls)) ? <p>{pl
      ? 'Historyczna część sesji nie zawiera wywołań per model ani pełnego usage. Zachowano dawną sumę tokenów i częściowy koszt; brakujących kosztów nie można odtworzyć.'
      : 'Historical session totals have no per-model call records or full usage. Original tokens and partial cost are retained; missing costs cannot be reconstructed.'}</p> : null}
  </details>
}
