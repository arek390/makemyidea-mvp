import type { LpmDevView } from '../../src/lib/server/problem-lpm/devProjection'

export type PendingOperation = {
  path: string
  body: Record<string, unknown>
  analyzeAfterSave?: boolean
}
export type OperationResponse = { view: LpmDevView; receipt?: { planApproval?: unknown } }

/** Persist each HTTP step before sending it. A retry repeats only the unconfirmed step. */
export async function executeOperation(initial: PendingOperation, hooks: {
  persist: (operation: PendingOperation | null) => void
  request: (path: string, body: Record<string, unknown>) => Promise<OperationResponse>
  onResult: (response: OperationResponse, operation: PendingOperation) => void
  onMessageSaved: () => void
  makeRun: (view: LpmDevView) => PendingOperation
}) {
  let operation = initial
  hooks.persist(operation)
  const saved = await hooks.request(operation.path, operation.body)
  hooks.onResult(saved, operation)
  if (operation.analyzeAfterSave) {
    operation = hooks.makeRun(saved.view)
    // Keep the run ID even if the connection fails or the browser is reloaded.
    hooks.persist(operation)
    hooks.onMessageSaved()
    const analyzed = await hooks.request(operation.path, operation.body)
    hooks.onResult(analyzed, operation)
    hooks.persist(null)
    return analyzed.view
  }
  hooks.persist(null)
  return saved.view
}
