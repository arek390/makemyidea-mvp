import type { Evidence, Session } from './model.ts'
import { validateEvidence } from './integrity.ts'
import { demand, identifier, keys, text } from './primitives.ts'

/** Exact, unique substring resolution. JS indices are the persisted UTF-16 offsets. */
export function resolveQuotedEvidence(s: Session, raw: unknown): Evidence {
  keys(raw, ['sourceId', 'quote']); identifier(raw.sourceId); text(raw.quote)
  const source = s.sources[raw.sourceId]
  demand(source && source.sessionId === s.matrix.sessionId && source.role === 'user', 'UNKNOWN_SOURCE')
  const start = source.content.indexOf(raw.quote)
  demand(start >= 0, 'QUOTE_NOT_FOUND')
  // Search from the next code unit, so overlapping occurrences are ambiguous too.
  demand(source.content.indexOf(raw.quote, start + 1) < 0, 'AMBIGUOUS_QUOTE')
  return validateEvidence(s, { sourceId: raw.sourceId, quote: raw.quote, start, end: start + raw.quote.length })
}

/** Transport quotes become canonical evidence; historical explicit ranges stay strictly validated. */
export function resolveEvidenceInputs(s: Session, value: unknown): unknown {
  if (Array.isArray(value)) return value.map(v => resolveEvidenceInputs(s, v))
  if (!value || typeof value !== 'object') return value
  const object = value as Record<string, unknown>
  if (Object.hasOwn(object, 'sourceId') && Object.hasOwn(object, 'quote')) {
    if (Object.hasOwn(object, 'start') || Object.hasOwn(object, 'end')) return validateEvidence(s, object)
    return resolveQuotedEvidence(s, object)
  }
  return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, resolveEvidenceInputs(s, item)]))
}
