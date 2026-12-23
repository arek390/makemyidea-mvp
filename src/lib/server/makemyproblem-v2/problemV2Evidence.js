import { randomUUID } from 'node:crypto'

const text = (value) => typeof value === 'string' && value.trim().length > 0
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
const fail = (reason) => { throw new Error(reason) }
export const sourceKey = (ref) => JSON.stringify([ref.messageId, ref.quote])

// Resolve only against stored text. No model offsets, fuzzy matching or semantic heuristics.
export function resolveSource(session, ref) {
  if (!shape(ref, ['messageId', 'quote']) || !text(ref.messageId) || !text(ref.quote)) fail('INVALID_SOURCE_REFERENCE')
  const index = session.messages.findIndex((message) => message.id === ref.messageId)
  const message = session.messages[index]
  if (!message) fail('UNKNOWN_SOURCE_MESSAGE')
  if (message.role !== 'user') fail('SOURCE_NOT_USER')
  if (['no_information', 'clarification_request'].includes(message.kind)) fail('SOURCE_NOT_SUBSTANTIVE')
  const start = message.content.indexOf(ref.quote)
  if (start < 0) fail('SOURCE_QUOTE_NOT_FOUND')
  if (message.content.indexOf(ref.quote, start + 1) >= 0) fail('AMBIGUOUS_SOURCE_QUOTE')
  return { index, start, end: start + ref.quote.length }
}

function refs(session, values, minimum = 1) {
  if (!Array.isArray(values) || values.length < minimum) fail('MISSING_EVIDENCE')
  return values.map((ref) => { resolveSource(session, ref); return { messageId: ref.messageId, quote: ref.quote } })
}

// Overlap prevents bypassing a disputed/superseded statement by quoting a narrower
// or wider fragment. Unrelated statements in the same message do not overlap.
function overlaps(session, a, b) {
  if (a.messageId !== b.messageId) return false
  const left = resolveSource(session, a), right = resolveSource(session, b)
  return left.start < right.end && right.start < left.end
}

export function evidenceEligibility(session, ref) {
  try { resolveSource(session, ref) } catch (error) { return { eligible: false, reasons: [error.message] } }
  const reasons = []
  for (const relation of session.supersessions || []) {
    if (overlaps(session, ref, relation.oldSource)) reasons.push(`superseded:${relation.id}`)
  }
  for (const issue of session.inconsistencies || []) {
    if (!issue.resolution && issue.sources.some((source) => overlaps(session, ref, source))) reasons.push(`disputed:${issue.id}`)
  }
  return { eligible: reasons.length === 0, reasons }
}

export function contradictionEligibility(session, contradiction) {
  const evidence = [...contradiction.evidenceForSideA, ...contradiction.evidenceForSideB]
    .map((source) => ({ source, ...evidenceEligibility(session, source) }))
  return { current: evidence.every((item) => item.eligible), evidence }
}

const eligibleRefs = (session, values) => {
  const result = refs(session, values)
  for (const ref of result) {
    const eligibility = evidenceEligibility(session, ref)
    if (!eligibility.eligible) fail(`INELIGIBLE_EVIDENCE:${eligibility.reasons.join(',')}`)
  }
  return result
}
const sameSources = (a, b) => JSON.stringify([...new Set(a.map(sourceKey))].sort()) === JSON.stringify([...new Set(b.map(sourceKey))].sort())

// Pure staged admission. The flow commits this state only after a successful
// structurally usable provider response, independently of question admission.
export function admitSemanticOutput(session, data, now = new Date().toISOString()) {
  const state = { ...session, contradictions: [...(session.contradictions || [])], supersessions: [...(session.supersessions || [])], inconsistencies: (session.inconsistencies || []).map((issue) => ({ ...issue })) }
  const rejected = [], admittedIds = [], relationErrors = [], ignoredInconsistencies = []
  const attempt = (kind, index, apply) => { try { apply() } catch (error) { relationErrors.push({ kind, index, reason: error.message }) } }

  for (const [index, correction] of data.supersessions.entries()) attempt('supersession', index, () => {
    if (!shape(correction, ['oldSource', 'newSource'])) fail('INVALID_SUPERSESSION')
    const old = resolveSource(state, correction.oldSource), next = resolveSource(state, correction.newSource)
    if (next.index <= old.index) fail('CORRECTION_MUST_BE_LATER')
    // A correction may resolve a dispute, but may never revive superseded evidence.
    if ((state.supersessions || []).some((item) => overlaps(state, item.oldSource, correction.newSource))) fail('REPLACEMENT_SUPERSEDED')
    const existing = state.supersessions.find((item) => sourceKey(item.oldSource) === sourceKey(correction.oldSource))
    if (existing) {
      if (sourceKey(existing.newSource) !== sourceKey(correction.newSource)) fail('CONFLICTING_SUPERSESSION')
      return
    }
    state.supersessions.push({ id: randomUUID(), ...correction, createdAt: now })
  })

  for (const [index, proposal] of data.inconsistencies.entries()) attempt('inconsistency', index, () => {
    if (!shape(proposal, ['sources', 'question']) || !text(proposal.question)) fail('INVALID_INCONSISTENCY')
    const sources = refs(state, proposal.sources, 2)
    if (new Set(sources.map(sourceKey)).size < 2) fail('INCONSISTENCY_REQUIRES_DISTINCT_SOURCES')
    // Exact source identity only: a validated explicit replacement wins over a
    // redundant same-pair issue. No natural-language correction inference here.
    const replacement = state.supersessions.find((item) => sameSources(sources, [item.oldSource, item.newSource]))
    if (replacement) {
      ignoredInconsistencies.push({ index, proposal, supersessionId: replacement.id, reason: 'PAIR_ALREADY_SUPERSEDED' })
      return
    }
    if (sources.some((ref) => state.supersessions.some((item) => overlaps(state, ref, item.oldSource)))) fail('INCONSISTENCY_USES_SUPERSEDED_SOURCE')
    if (state.inconsistencies.some((issue) => sameSources(issue.sources, sources))) return
    state.inconsistencies.push({ id: randomUUID(), sources, question: proposal.question, createdAt: now, resolution: null })
  })

  for (const [index, resolution] of data.resolutions.entries()) attempt('resolution', index, () => {
    if (!shape(resolution, ['issueId', 'evidence', 'explanation']) || !text(resolution.explanation)) fail('INVALID_RESOLUTION')
    const issue = state.inconsistencies.find((item) => item.id === resolution.issueId)
    if (!issue) fail('UNKNOWN_INCONSISTENCY')
    if (issue.resolution) return
    const evidence = refs(state, resolution.evidence)
    const latestIssueMessage = Math.max(...issue.sources.map((ref) => resolveSource(state, ref).index))
    if (evidence.some((ref) => resolveSource(state, ref).index <= latestIssueMessage)) fail('RESOLUTION_REQUIRES_LATER_USER_EVIDENCE')
    // Ignore the issue being resolved, but reject evidence disputed elsewhere.
    eligibleRefs({ ...state, inconsistencies: state.inconsistencies.filter((item) => item.id !== issue.id) }, evidence)
    issue.resolution = { evidence, explanation: resolution.explanation, createdAt: now }
  })

  // Existing issues cannot be silently erased or resolved with their own old
  // evidence. Require the normal later-user-evidence resolution path before
  // committing a replacement of that exact pair.
  for (const [index, issue] of state.inconsistencies.entries()) {
    if (!issue.resolution && state.supersessions.some((item) => sameSources(issue.sources, [item.oldSource, item.newSource]))) {
      relationErrors.push({ kind: 'inconsistency', index, reason: 'SUPERSESSION_REQUIRES_ISSUE_RESOLUTION' })
    }
  }

  // Do not pick a winner from contradictory/malformed updates (for example two
  // different replacements for one statement). Preserve the last validated state.
  if (relationErrors.length) {
    ignoredInconsistencies.length = 0
    state.supersessions = [...(session.supersessions || [])]
    state.inconsistencies = (session.inconsistencies || []).map((issue) => ({ ...issue }))
  }

  for (const [index, candidate] of data.contradictions.entries()) {
    try {
      if (!shape(candidate, ['sideA', 'sideB', 'reason', 'evidenceForSideA', 'evidenceForSideB']) || !['sideA', 'sideB', 'reason'].every((key) => text(candidate[key]))) fail('INVALID_CONTRADICTION')
      // A malformed semantic update might hide a correction/dispute. Fail closed
      // for admissions in this batch, while keeping valid independent questions.
      if (relationErrors.length) fail('UNSAFE_SEMANTIC_UPDATES')
      const evidenceForSideA = eligibleRefs(state, candidate.evidenceForSideA)
      const evidenceForSideB = eligibleRefs(state, candidate.evidenceForSideB)
      const existing = state.contradictions.find((item) => item.sideA === candidate.sideA && item.sideB === candidate.sideB && item.reason === candidate.reason
        && sameSources(item.evidenceForSideA, evidenceForSideA) && sameSources(item.evidenceForSideB, evidenceForSideB))
      if (existing) continue
      const contradiction = { id: randomUUID(), ...candidate, evidenceForSideA, evidenceForSideB, createdAt: now }
      state.contradictions.push(contradiction)
      admittedIds.push(contradiction.id)
    } catch (error) { rejected.push({ index, candidate, reason: error.message }) }
  }
  return { state, admittedIds, rejected, relationErrors, ignoredInconsistencies }
}

// Stored snapshots are still client-owned; validate their references on every read.
export function validateSemanticState(session) {
  const seen = new Set()
  for (const item of [...session.contradictions, ...session.supersessions, ...session.inconsistencies]) {
    if (!text(item.id) || seen.has(item.id) || !text(item.createdAt)) fail('INVALID_SEMANTIC_STATE')
    seen.add(item.id)
  }
  for (const item of session.contradictions) {
    if (!['sideA', 'sideB', 'reason'].every((key) => text(item[key]))) fail('INVALID_CONTRADICTION')
    refs(session, item.evidenceForSideA); refs(session, item.evidenceForSideB)
  }
  for (const item of session.supersessions) {
    if (resolveSource(session, item.newSource).index <= resolveSource(session, item.oldSource).index) fail('INVALID_SUPERSESSION')
  }
  for (const issue of session.inconsistencies) {
    refs(session, issue.sources, 2)
    if (!text(issue.question)) fail('INVALID_INCONSISTENCY')
    if (issue.resolution !== null) {
      refs(session, issue.resolution.evidence)
      if (!text(issue.resolution.explanation) || !text(issue.resolution.createdAt)) fail('INVALID_RESOLUTION')
      if (issue.resolution.evidence.some((ref) => resolveSource(session, ref).index <= Math.max(...issue.sources.map((source) => resolveSource(session, source).index)))) fail('INVALID_RESOLUTION')
    }
  }
}
