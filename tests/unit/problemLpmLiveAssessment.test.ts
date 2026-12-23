import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import captured from '../fixtures/problemLpmLiveAssessment.json'
import { parseSemanticDecision, SEMANTIC_CONTRACT_VERSION, type SemanticDecision } from '../../src/lib/server/problem-lpm/semanticDecision'
import { compileSemanticDecision, prepareSemanticCompilation } from '../../src/lib/server/problem-lpm/semanticCompiler'
import { initialSession, type Source } from '../../src/lib/server/problem-lpm/model'

describe('exact recorded PROPOSE assessment failure; offline replay, no model quality claim', () => {
  it('reproduces the historical parser error without altering the recorded response', () => {
    expect(createHash('sha256').update(captured.rawResponse).digest('hex')).toBe(captured.responseSha256)
    const d = JSON.parse(captured.rawResponse)
    expect(d.decision.strategy).toBe('PROPOSE')
    expect(d.decision.assessment).toMatchObject({ route: 'simple', sufficient: true, complexity: { simple: true } })
    try { parseSemanticDecision(captured.rawResponse, SEMANTIC_CONTRACT_VERSION); throw Error('Expected rejection') } catch (error) {
      expect(error).toMatchObject({ code: captured.error.code, path: captured.error.path })
      expect((error as Error).message).toContain('For PROPOSE, set /decision/assessment to null')
    }
  })
  it('the explicit null repair preserves all substantive content and passes the parser, but exposes a separate quote error', () => {
    const original = JSON.parse(captured.rawResponse) as SemanticDecision, corrected = structuredClone(original)
    corrected.decision.assessment = null
    const parsed = parseSemanticDecision(corrected, SEMANTIC_CONTRACT_VERSION)
    expect(parsed).toEqual({ ...original, decision: { ...original.decision, assessment: null } })
    expect(original.decision.assessment).not.toBeNull()
    const s = initialSession(captured.sessionId, 'pl')
    for (const source of captured.sources) s.sources[source.id] = source as Source
    try { compileSemanticDecision(parsed, s, prepareSemanticCompilation(s, 'offline_assessment')); throw Error('Expected quote rejection') } catch (error) {
      expect(error).toMatchObject({ code: 'QUOTE_NOT_FOUND', path: '/understanding/claims/1/content/evidence/0' })
    }
    expect(s.matrix.strategy).toBeNull()
    expect(s.matrix.planItems).toEqual({})
  })
})
