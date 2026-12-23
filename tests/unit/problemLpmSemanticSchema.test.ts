import { describe, expect, it } from 'vitest'
import { parseSemanticDecision, SEMANTIC_CONTRACT_VERSION as version, SEMANTIC_DECISION_SCHEMA, type JsonSchema } from '../../src/lib/server/problem-lpm/semanticDecision'
import { askDecision, existingSeed, planDecision, proposeDecision, semanticDecision } from '../fixtures/problemLpmSemantic'
const parse = (value: unknown) => parseSemanticDecision(value, version)

describe('Semantic Decision v1: schema/parser only, no admission', () => {
  it('has one static closed object root and recursively closed required object fields', () => {
    expect(Object.keys(SEMANTIC_DECISION_SCHEMA.properties!)).toEqual(['understanding', 'decision', 'response'])
    function visit(schema: JsonSchema) {
      if (schema.type === 'object') { expect(schema.additionalProperties).toBe(false); expect(schema.required).toEqual(Object.keys(schema.properties!)) }
      Object.values(schema.properties || {}).forEach(visit); schema.anyOf?.forEach(visit); if (schema.items) visit(schema.items)
      Object.values(schema.$defs || {}).forEach(visit)
    }
    visit(SEMANTIC_DECISION_SCHEMA)
    const serialized = JSON.stringify(SEMANTIC_DECISION_SCHEMA)
    for (const technical of ['opId', 'dependsOn', 'revision', 'expectation', 'start', 'end', 'group', 'local']) expect(serialized).not.toContain(`"${technical}"`)
  })
  it('parses ASK and JSON text without changing any content or mutating the input', () => {
    const d = askDecision(), before = structuredClone(d)
    expect(parse(d)).toEqual(before); expect(parse(JSON.stringify(d))).toEqual(before); expect(d).toEqual(before)
  })
  it.each(['ASK', 'DEEPEN', 'CONFIRM'] as const)('supports strategy %s without imposing a strategy sequence', mode => {
    expect(parse(semanticDecision(mode)).decision.strategy).toBe(mode)
  })
  it('supports a real PROPOSE without a question and both PLAN routes', () => {
    expect(parse(proposeDecision()).response.type).toBe('directions')
    expect(parse(planDecision(existingSeed(3, true), 'standard')).decision.assessment!.route).toBe('standard')
    expect(parse(planDecision(existingSeed(1, true), 'simple')).decision.assessment!.route).toBe('simple')
  })
  it.each(['ASK', 'DEEPEN', 'PROPOSE', 'CONFIRM'] as const)('%s requires null assessment and provides an exact correction without changing strategy', mode => {
    const d = mode === 'PROPOSE' ? proposeDecision() : semanticDecision(mode)
    const bad = { ...d, decision: { ...d.decision, assessment: planDecision(existingSeed(1, true), 'simple').decision.assessment } }
    try { parse(bad); throw Error('Expected rejection') } catch (error) {
      expect(error).toMatchObject({ code: 'UNEXPECTED_PLAN_ASSESSMENT', path: '/decision/assessment' })
      expect((error as Error).message).toContain(`For ${mode}, set /decision/assessment to null`)
    }
    const corrected = { ...bad, decision: { ...bad.decision, assessment: null } }
    expect(parse(corrected)).toEqual(d)
    const { assessment: _assessment, ...missing } = d.decision
    expect(() => parse({ ...d, decision: missing })).toThrow('MISSING_FIELD at /decision/assessment')
  })
  it.each(['opId', 'dependsOn', 'revision', 'expectation', 'nextAction'])('rejects model-owned technical/alternate root field %s', key => {
    expect(() => parse({ ...askDecision(), [key]: 'forbidden' })).toThrow(`/${key}`)
  })
  it('forbids extra fields inside QuestionItem and free-text await requests', () => {
    const d = askDecision(); if (d.response.type === 'questions') Object.assign(d.response.questions[0], { nextAction: 'Powiedz coś jeszcze' })
    expect(() => parse(d)).toThrow('nextAction')
    expect(() => parse({ ...semanticDecision(), response: { type: 'await_user', action: { type: 'provide_information', reason: 'Podaj informacje' } } })).toThrow('INVALID_VARIANT')
    expect(() => parse({ ...semanticDecision(), response: { type: 'notice', text: 'Podaj informacje' } })).toThrow('INVALID_VARIANT')
  })
  it('requires a thread and required QuestionItem fields, disallows a new previous interaction', () => {
    const d = askDecision(); if (d.response.type !== 'questions') throw Error('fixture')
    const q = d.response.questions[0]
    expect(() => parse({ ...d, response: { type: 'questions', questions: [{ ...q, thread: null }] } })).toThrow('INVALID_VARIANT')
    expect(() => parse({ ...d, response: { type: 'questions', questions: [{ ...q, previousInteractions: [{ kind: 'interaction', new: 'ghost' }] }] } })).toThrow('FORBIDDEN_FIELD')
  })
  it('allows retain only in existing record variants and never explicit offsets', () => {
    const d = askDecision(); if (!d.understanding.goal) throw Error('fixture')
    const goal = d.understanding.goal
    expect(() => parse({ ...d, understanding: { ...d.understanding, goal: { ...goal, content: { ...goal.content, evidence: { retain: true } } } } })).toThrow('INVALID_LIST at /understanding/goal/content/evidence')
    expect(() => parse({ ...d, understanding: { ...d.understanding, goal: { ...goal, content: { ...goal.content, evidence: [{ sourceId: 'source_1', quote: 'Chcę', start: 0, end: 4 }] } } } })).toThrow('start')
    const update = { subject: { id: 'goal_existing' }, content: { ...d.understanding.goal.content, evidence: { retain: true } } }
    expect(parse({ ...d, understanding: { ...d.understanding, goal: update } }).understanding.goal).toEqual(update)
  })
  it('rejects quote start/end, loose reference variants and kind/status mismatches', () => {
    const d = askDecision()
    expect(() => parse({ ...d, decision: { ...d.decision, focus: [{ kind: 'thread', id: 'x', new: 'x' }] } })).toThrow('FORBIDDEN_FIELD')
    expect(() => parse({ ...d, understanding: { ...d.understanding, claims: [{ subject: { new: 'h' }, content: { kind: 'fact', statement: 'f', evidence: [], status: 'supported' } }] } })).toThrow('INVALID_ENUM')
  })
  it('rejects PLAN awaiting review/null/false assessment and invalid cardinality/simple judgment', () => {
    const d = planDecision(existingSeed(3, true), 'standard')
    expect(() => parse({ ...d, response: { type: 'await_user', action: { type: 'review_interpretations', targets: [{ kind: 'claim', id: 'claim_1' }] } } })).toThrow('INVALID_PLAN_RESPONSE')
    expect(() => parse({ ...d, decision: { ...d.decision, assessment: null } })).toThrow('MISSING_PLAN_ASSESSMENT')
    expect(() => parse({ ...d, decision: { ...d.decision, assessment: { ...d.decision.assessment, sufficient: false } } })).toThrow('sufficient')
    expect(() => parse(planDecision(existingSeed(2, true), 'standard'))).toThrow('selected')
    const simple = planDecision(existingSeed(1, true), 'simple')
    expect(() => parse({ ...simple, decision: { ...simple.decision, assessment: { ...simple.decision.assessment, complexity: { simple: false, reason: 'Złożony' } } } })).toThrow('complexity')
  })
  it('rejects PROPOSE promise without actual directions or pending review', () => {
    expect(() => parse(semanticDecision('PROPOSE'))).toThrow('MISSING_PROPOSE_DIRECTIONS')
  })
  it('enforces closed version dispatch, malformed JSON and literal JSON values', () => {
    expect(() => parseSemanticDecision(askDecision(), 'guess')).toThrow('UNSUPPORTED_SEMANTIC_VERSION')
    expect(() => parse('{')).toThrow('MALFORMED_JSON')
    expect(() => parse({ ...askDecision(), ignored: undefined })).toThrow('INVALID_JSON_VALUE')
    expect(() => parse(Object.create(askDecision()))).toThrow('INVALID_JSON_VALUE')
  })
  it('enforces max three QuestionItems without classifying question wording', () => {
    const d = askDecision(); if (d.response.type !== 'questions') throw Error('fixture')
    const q = d.response.questions[0]
    expect(() => parse({ ...d, response: { type: 'questions', questions: Array(4).fill(q) } })).toThrow('cardinality')
  })
  it('rejects a new question outside response.QuestionItem instead of detecting questions in prose', () => {
    const d = askDecision()
    expect(() => parse({ ...d, understanding: { ...d.understanding, questions: [{ text: 'Nowe pytanie?' }] } })).toThrow('/understanding/questions')
    expect(() => parse({ ...d, decision: { ...d.decision, question: 'Nowe pytanie?' } })).toThrow('/decision/question')
  })
})
