import { describe, expect, it, vi } from 'vitest'
import { buildLpmSessionReport, reportSanitizer } from '../../src/lib/server/problem-lpm/devSessionReport'
import { initialSession, type Event, type Receipt } from '../../src/lib/server/problem-lpm/model'
import { copySessionReport } from '../../dev/lpm-ui/sessionReport'
import { claim, planItem, quote, ref, strategy, thread } from '../fixtures/problemLpm'

describe('LPM session Markdown export', () => {
  it('includes every matrix collection, closed outcomes, evidence offsets and the existing PLAN assessment check', () => {
    const s = initialSession('lpm_matrix', 'pl'), evidence = quote('source_id', 'Dowód')
    s.matrix.goal = { id: 'goal_id', revision: 1, eventSequence: 1, review: 'accepted', data: { statement: 'Cel', successCriterion: 'Kryterium', evidence: [evidence] } }
    s.matrix.claims.fact_id = { id: 'fact_id', revision: 1, eventSequence: 1, review: 'accepted', data: { ...claim(evidence), kind: 'fact', status: 'asserted', statement: 'Fakt' } }
    s.matrix.claims.hypothesis_id = { id: 'hypothesis_id', revision: 1, eventSequence: 1, review: 'accepted', data: claim(evidence) }
    s.matrix.threads.thread_id = { id: 'thread_id', revision: 1, eventSequence: 1, data: { ...thread(), status: 'closed', outcome: 'Pełny wynik wątku' } }
    s.matrix.relations.relation_id = { id: 'relation_id', revision: 1, eventSequence: 1, data: { kind: 'contradiction', endpoints: [ref('claim', 'fact_id'), ref('claim', 'hypothesis_id')], evidence: [evidence], reason: 'Opis sprzeczności', status: 'open', resolutionEvidence: [] } }
    s.matrix.planItems.plan_id = { id: 'plan_id', revision: 1, eventSequence: 1, data: planItem('fact_id') }
    s.matrix.strategy = { id: 'strategy_id', revision: 1, eventSequence: 1, data: { ...strategy(), mode: 'PLAN', assessment: { route: 'simple', sufficient: false, reason: 'Brakuje oceny', distinctnessReason: 'Uzasadnienie', selected: [ref('planItem', 'plan_id')], complexity: null, dispositions: [] } } }
    const report = buildLpmSessionReport(s, [], [])
    for (const value of ['goal_id', 'fact_id', 'hypothesis_id', 'thread_id', 'relation_id', 'plan_id', 'strategy_id', 'source_id', '"start": 0', '"end": 5', 'Pełny wynik wątku', 'Opis sprzeczności', '"assessmentCheck": "INSUFFICIENT_ASSESSMENT"']) expect(report).toContain(value)
  })
  it('keeps a long chronological history, IDs and snapshot boundary without modifying input', () => {
    const s = initialSession('lpm_report', 'pl')
    s.matrix.matrixRevision = 400; s.matrix.lastEventSequence = 400
    const receipts: Receipt[] = [], events: Event[] = []
    for (let sequence = 1; sequence <= 401; sequence++) {
      const source = { id: `source_${sequence}`, sessionId: s.matrix.sessionId, content: `Wypowiedź ${sequence}: ${'pełna treść '.repeat(100)}`, role: 'user' as const, sequence, replyToInteractionId: null, score: null }
      const receipt: Receipt = { commandId: `command_${sequence}`, requestHash: `hash_${sequence}`, baseRevision: sequence - 1, resultRevision: sequence, technicalStatus: 'applied', facilitationStatus: 'not_requested', operations: [], localIds: {} }
      events.unshift({ type: 'committed', sessionId: s.matrix.sessionId, sequence, revision: sequence, commandId: receipt.commandId, changes: [{ kind: 'source', value: source }], step: null, receipt })
      receipts.unshift(receipt)
      if (sequence <= 400) s.sources[source.id] = source
    }
    const before = JSON.stringify({ s, events, receipts })
    const report = buildLpmSessionReport(s, events, receipts, { exportedAt: '2026-10-10T10:00:00.000Z' })
    expect(report).toContain('2026-10-10T10:00:00.000Z'); expect(report).toContain('problem-lpm-v1')
    expect(report).toContain(JSON.stringify(s.sources.source_400.content))
    expect(report.indexOf('### Zdarzenie 2\n')).toBeLessThan(report.indexOf('### Zdarzenie 10\n'))
    expect(report.match(/### Zdarzenie /g)).toHaveLength(400)
    expect(report).not.toContain('source_401'); expect(report).not.toContain('command_401')
    expect(JSON.stringify({ s, events, receipts })).toBe(before)
  })

  it('redacts known secrets, credentials in nested data, pasted logs and private keys; keeps diagnostic IDs and usage', () => {
    const clean = reportSanitizer(['opaque-known-secret']).clean
    const output = JSON.stringify(clean({ id: '4f6706a1-ba5e-43cc-b42a-a54dc79296c4', testsInsightIndex: 2,
      error: 'UNKNOWN_REFERENCE', usage: { input: 123, output: 45, reasoning: null }, costUsd: null,
      nested: [{ Authorization: 'opaque-auth', cookie: 'opaque-cookie', OPENAI_API_KEY: 'opaque-api', refresh_token: 'opaque-refresh', password: 'opaque-pass' }],
      content: 'plain opaque-known-secret\nAuthorization: Bearer opaque-bearer\nCookie: user=opaque-user; session=opaque-session\nAPI_KEY="opaque-label"\nhttps://name:opaque-url@example.com\nsk-proj-123456789abcdef\neyJabc.def.ghi\n-----BEGIN PRIVATE KEY-----\nopaque-pem\n-----END PRIVATE KEY-----',
      pastedJson: '{"Cookie": "opaque-json-cookie"}',
      systemPrompt: 'prompt-must-not-export', headers: { any: 'header-must-not-export' }, rawResponse: 'raw-must-not-export',
    }))
    for (const forbidden of ['opaque-', 'sk-proj-', 'eyJabc', 'prompt-must-not-export', 'header-must-not-export', 'raw-must-not-export']) expect(output).not.toContain(forbidden)
    expect(output).toContain('4f6706a1-ba5e-43cc-b42a-a54dc79296c4'); expect(output).toContain('UNKNOWN_REFERENCE')
    expect(output).toContain('"input":123'); expect(output).toContain('"costUsd":null')
  })

  it('reports copy success only after Clipboard resolves, and retains the complete report after denial', async () => {
    const report = { sessionId: 'lpm_one', markdown: '# complete\n' + 'history'.repeat(200000) }
    let complete!: () => void
    const write = vi.fn(() => new Promise<void>(r => { complete = r }))
    let finished = false
    const pending = copySessionReport(async () => report, write).then(r => { finished = true; return r })
    await Promise.resolve(); expect(finished).toBe(false); expect(write).toHaveBeenCalledWith(report.markdown)
    complete(); expect(await pending).toMatchObject({ status: 'success', message: 'Skopiowano sesję' })
    const denied = await copySessionReport(async () => report, async () => { throw new Error('NotAllowedError secret-body') })
    expect(denied.status).toBe('error'); expect(denied.report).toEqual(report)
    expect(denied.message).not.toContain('Skopiowano'); expect(denied.message).not.toContain('secret-body')
    expect(denied.message).toContain('.md')
    const unavailable = await copySessionReport(async () => report, () => { throw new TypeError('clipboard unavailable') })
    expect(unavailable.status).toBe('error')
  })

  it('never copies stale React data or reports success if the backend read fails', async () => {
    const write = vi.fn()
    const result = await copySessionReport(async () => { throw new Error('HTTP_401') }, write)
    expect(result).toMatchObject({ status: 'error', report: null }); expect(write).not.toHaveBeenCalled()
  })
})
