import fs from 'node:fs/promises';
import path from 'node:path';
import { ChatEngine } from '../engine2-light-phase2b/engine.mjs';
import { reliability } from './report.mjs';
import { fail, freshJson } from './config.mjs';

// Human and fixed replay share ChatEngine, memory admission, prompts and ledger.
// Only the experiment treats rejected, safely unapplied operations as a stop.
export class HumanChatEngine extends ChatEngine {
  constructor(options) {
    super(options);
    this.observationFailures = [];
  }
  // Different durable identity also isolates browser pending/draft keys when an
  // operator switches between Human and Fixed Replay on the same local port.
  async create(key = 'human-matrix-final-20261030') { return super.create(key); }
  async observe(operation, action) {
    try { return await action(); }
    catch (error) {
      this.observationFailures.push({ operation,
        code: /^[A-Z_]+$/.test(error.code ?? '') ? error.code : 'OBSERVATION_FAILED' });
      return null;
    }
  }
  async snapshot(id, turnId, name) {
    // Read authoritative state outside the optional write: read failure is critical.
    const state = await this.store.read(id);
    return this.observe(`snapshot:${name}`, async () => {
      const dir = path.join(this.root, 'turns', turnId);
      await fs.mkdir(dir, { recursive: true });
      await freshJson(path.join(dir, `${name}.json`), state);
      return true;
    });
  }
  async patchTurn(id, turnId, patch) {
    await super.patchTurn(id, turnId, patch);
    if (['completed', 'partial', 'failed'].includes(patch.classifierStatus) && !patch.facilitatorStatus) {
      await this.snapshot(id, turnId, 'classified');
    }
  }
  async process(id, turn, message) {
    await this.snapshot(id, turn.id, 'before');
    if (turn.kind === 'perspective_choice') await this.snapshot(id, turn.id, 'classified');
    await super.process(id, turn, message);
    await this.snapshot(id, turn.id, 'after');
    const diagnostics = await this.diagnostics(id);
    await this.observe('snapshot:diagnostics', () => freshJson(path.join(this.root, 'turns', turn.id, 'diagnostics.json'), diagnostics));
  }
  async assertRunnable(id, key) {
    const state = await this.state(id);
    // A duplicate acknowledgement may still be read after a failed turn.
    if (!state.phase2b.turns.some(t => t.key === key) && criticalTurnFailure(state)) throw fail('CRITICAL_RUNTIME_STOP');
  }
  async submit(id, body) { await this.assertRunnable(id, body.key); return super.submit(id, body); }
  async choosePerspective(id, body) { await this.assertRunnable(id, body.key); return super.choosePerspective(id, body); }
  async view(id) {
    const view = await super.view(id);
    return { ...view, evaluationReliability: reliability(view.session),
      observationFailures: [...this.observationFailures] };
  }
}

// Partial admission never mutates invalid input into accepted data. A failed or
// interrupted execution, however, needs investigation before further model work.
export function criticalTurnFailure(state) {
  return state.phase2b.turns.some(t => ['failed', 'interrupted'].includes(t.status));
}
