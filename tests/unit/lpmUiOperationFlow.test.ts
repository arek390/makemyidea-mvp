import { describe, expect, it, vi } from 'vitest'
import { executeOperation, type PendingOperation, type OperationResponse } from '../../dev/lpm-ui/operationFlow'
import { initialSession } from '../../src/lib/server/problem-lpm/model'
import { projectLpmDev } from '../../src/lib/server/problem-lpm/devProjection'

function fixture(fail: 'save' | 'run' | null = null) {
  const view = projectLpmDev(initialSession('lpm_test', 'pl'), [])
  let pending: PendingOperation | null = null, failed = false, saves = 0, analyses = 0
  const applied = new Map<string, OperationResponse>()
  const saved = vi.fn(), result = vi.fn()
  const hooks = {
    persist: (operation: PendingOperation | null) => { pending = operation && structuredClone(operation) },
    request: vi.fn(async (path: string, body: Record<string, unknown>) => {
      const key = String(body.commandId)
      if (!applied.has(key)) {
        if (path.endsWith('/commands')) { saves++; view.matrix.matrixRevision++ } else analyses++
        applied.set(key, { view: structuredClone(view) })
      }
      // The server committed, but its response was lost.
      if (!failed && ((fail === 'save' && path.endsWith('/commands')) || (fail === 'run' && path.endsWith('/run')))) {
        failed = true; throw new Error('NETWORK_ERROR')
      }
      return applied.get(key)!
    }),
    onResult: result, onMessageSaved: saved,
    makeRun: vi.fn((v: typeof view) => ({ path: '/sessions/lpm_test/run', body: { commandId: 'analysis-id', expectedRevision: v.matrix.matrixRevision } })),
  }
  const operation = { path: '/sessions/lpm_test/commands', body: { commandId: 'message-id', content: 'Cel' }, analyzeAfterSave: true }
  return { hooks, operation, pending: () => pending, counts: () => ({ saves, analyses }), saved, result }
}

describe('LPM UI two-step send flow', () => {
  it('saves first, analyzes using the returned revision, then clears pending state', async () => {
    const f = fixture()
    await executeOperation(f.operation, f.hooks)
    expect(f.hooks.request.mock.calls.map(([path]) => path)).toEqual(['/sessions/lpm_test/commands', '/sessions/lpm_test/run'])
    expect(f.hooks.request.mock.calls[1][1]).toMatchObject({ expectedRevision: 1 })
    expect(f.counts()).toEqual({ saves: 1, analyses: 1 })
    expect(f.saved).toHaveBeenCalledTimes(1); expect(f.result).toHaveBeenCalledTimes(2); expect(f.pending()).toBeNull()
  })
  it.each(['save', 'run'] as const)('retries only unconfirmed %s with the same ID after response loss/reload', async phase => {
    const f = fixture(phase)
    await expect(executeOperation(f.operation, f.hooks)).rejects.toThrow('NETWORK_ERROR')
    const stored = JSON.parse(JSON.stringify(f.pending())) as PendingOperation
    expect(stored.body.commandId).toBe(phase === 'save' ? 'message-id' : 'analysis-id')
    expect(f.saved).toHaveBeenCalledTimes(phase === 'save' ? 0 : 1)
    await executeOperation(stored, f.hooks)
    expect(f.counts()).toEqual({ saves: 1, analyses: 1 })
    expect(f.hooks.makeRun).toHaveBeenCalledTimes(1)
    expect(f.pending()).toBeNull()
  })
  it('continues without appending a new message', async () => {
    const f = fixture()
    await executeOperation({ path: '/sessions/lpm_test/run', body: { commandId: 'continue-id' } }, f.hooks)
    expect(f.counts()).toEqual({ saves: 0, analyses: 1 }); expect(f.saved).not.toHaveBeenCalled()
  })
})
