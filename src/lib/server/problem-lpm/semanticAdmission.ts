import type { Session } from './model.ts'
import { SEMANTIC_ADMISSION_PROFILE } from './integrity.ts'
import { demand } from './primitives.ts'
import { reduceBatch } from './reducer.ts'
import { SEMANTIC_CONTRACT_VERSION } from './semanticDecision.ts'
import { SEMANTIC_COMPILER_VERSION, prepareSemanticCompilation, type CompiledSemanticDecision } from './semanticCompiler.ts'

/** Isolated B2 admission adapter for trusted compiler output. No Gateway routing,
 * provider dispatch, result manifest or facilitation completion is installed here.
 * Call inside the existing synchronous repository callback, under its owner/CAS checks.
 */
export function reduceCompiledSemanticDecision(previous: Session, compiled: CompiledSemanticDecision, commandId: string, requestHash: string) {
  demand(compiled.contractVersion === SEMANTIC_CONTRACT_VERSION && compiled.compilerVersion === SEMANTIC_COMPILER_VERSION, 'UNSUPPORTED_SEMANTIC_ADMISSION_VERSION')
  const current = prepareSemanticCompilation(previous, compiled.batch.rootStepId)
  demand(compiled.baseRevision === current.baseRevision && compiled.snapshotHash === current.snapshotHash, 'STALE_COMPILATION_SNAPSHOT')
  return reduceBatch(previous, compiled.batch, commandId, requestHash, SEMANTIC_ADMISSION_PROFILE)
}
