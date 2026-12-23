import type { Principal } from '../../src/lib/server/problem-lpm/model'
import type { LpmRepository } from '../../src/lib/server/problem-lpm/repository'
import type { ControllerProvider } from '../../src/lib/server/problem-lpm/controllerProvider'
import { LpmCommandGateway } from '../../src/lib/server/problem-lpm/gateway'
import { LpmStrategyController, type ControllerLimits } from '../../src/lib/server/problem-lpm/controller'
import { LEGACY_CONTROLLER_VERSIONS } from '../../src/lib/server/problem-lpm/controllerVersions'
import { stableId } from '../../src/lib/server/problem-lpm/primitives'

/** Historical v3 fixtures: pin the old begin explicitly before exercising the real
 * Controller. Production new-run default remains semantic; no runtime override. */
export class HistoricalLpmTestController extends LpmStrategyController {
  constructor(private historicalGateway: LpmCommandGateway<LpmRepository>, provider: ControllerProvider, limits: Partial<ControllerLimits> = {}) { super(historicalGateway, provider, limits) }
  override async run(owner: Principal, sessionId: string, commandId: string, resumeOf: string | null = null) {
    const s = await this.historicalGateway.read(owner, sessionId)
    if (!s.controllerRuns?.[commandId] && !resumeOf) {
      const now = Date.now()
      await this.historicalGateway.recordController(owner, sessionId, stableId('historical-test-begin', commandId), s.matrix.matrixRevision, { type: 'begin', runId: commandId, resumeOf, now, deadlineAt: now + this.limits.cycleMs, versions: LEGACY_CONTROLLER_VERSIONS })
    }
    return super.run(owner, sessionId, commandId, resumeOf)
  }
}
