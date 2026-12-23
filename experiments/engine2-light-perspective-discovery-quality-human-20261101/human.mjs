import fs from 'node:fs/promises';
import path from 'node:path';
import { ChatEngine } from '../engine2-light-phase2b/engine.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { applyDiscoveryOperation } from '../engine2-light-phase2b/discovery.mjs';
import { humanLimitReason } from '../engine2-light-phase2b/accounting.mjs';
import { unsettledCallBlocks } from '../engine2-light-phase2b/transport.mjs';
import { adapterFor } from '../engine2-light-model-ab/transport.mjs';
import { digest, fail, freshJson, versions } from './config.mjs';

const RUN_ID = `light_${digest('perspective-discovery-human-lifecycle-1')}`;
const now = () => new Date().toISOString();
const keyValid = key => typeof key === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(key);
export function availability(view, run, config, settling = false) {
  const common = run.status !== 'active' ? (run.status === 'ended' ? 'RUN_ENDED' : 'RUN_NOT_STARTED')
    : view.busy || settling ? 'TURN_IN_PROGRESS'
      : view.session.phase2b.discovery.stop?.reason
        ?? (view.calls.some(c => unsettledCallBlocks(c, config)) ? 'UNSETTLED_PREVIOUS_CALL' : null)
        ?? humanLimitReason(view, { ...config, maxTurns: undefined });
  const sendReason = common ?? (view.counters.userTurns >= config.maxTurns ? 'TURN_LIMIT' : null);
  return { canSend: !sendReason, reason: sendReason, canControl: !common, controlReason: common };
}
export class HumanDiscoveryEngine extends ChatEngine {
  constructor(options) { super(options); this.observationFailures = []; }
  async observe(operation, action) {
    try { return await action(); }
    catch (e) { this.observationFailures.push({ operation, code: /^[A-Z_]+$/.test(e.code ?? '') ? e.code : 'OBSERVATION_FAILED' }); return false; }
  }
  async snapshot(id, turnId, name, savedState) {
    const state = savedState ?? await this.state(id);
    return this.observe(`snapshot:${name}`, async () => {
      const file = path.join(this.root, 'turns', turnId, `${name}.json`);
      try { await freshJson(file, state); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      return true;
    });
  }
  async patchTurn(id, turnId, patch) {
    await super.patchTurn(id, turnId, patch);
    if (['completed', 'partial', 'failed'].includes(patch.classifierStatus) && !patch.facilitatorStatus) {
      await this.snapshot(id, turnId, 'classified');
    }
  }
}
export function liveAdapter(engine, apiKey) {
  return adapterFor({ apiKey, config: engine.config, saveWire: async wire => {
    const calls = (await engine.ledger.all()).filter(c => c.status === 'reserved');
    if (calls.length !== 1) throw fail('WIRE_CALL_AMBIGUOUS');
    await engine.observe('wire', () => freshJson(path.join(engine.root, 'wire', `${calls[0].id}.json`), wire));
  } });
}

export class HumanDiscoverySession {
  constructor(engine, id) {
    this.engine = engine; this.id = id; this.store = engine.store;
    this.config = { ...engine.config, title: 'Perspective Discovery',
      humanSession: { sessionId: id, interaction: 'human', explicitStart: true } };
    this.lifecycle = new FileSessionStore(path.join(engine.root, 'browser'));
    this.commanding = false; this.settling = null; this.ending = null;
  }
  checkId(id) { if (id !== this.id) throw fail('SESSION_NOT_FOUND'); }
  state(id) { this.checkId(id); return this.engine.state(id); }
  async create() { throw fail('SINGLE_SESSION_ONLY'); }
  async initialize() {
    await this.lifecycle.transact(RUN_ID, state => ({ state: state ?? { status: 'awaiting_start', startedAt: null,
      endedAt: null, endReason: null, exportSaved: false }, value: null }));
  }
  runState() { return this.lifecycle.read(RUN_ID); }
  async view(id) {
    this.checkId(id);
    const view = await this.engine.view(id), run = await this.runState();
    return { ...view, versions, browserRun: run, busy: view.busy || Boolean(this.settling),
      continuation: availability(view, run, this.engine.config, Boolean(this.settling)),
      observationFailures: [...this.engine.observationFailures] };
  }
  async start(id, body) {
    this.checkId(id); if (!keyValid(body?.key)) throw fail('INVALID_KEY');
    await this.lifecycle.transact(RUN_ID, state => {
      if (state.status === 'ended') throw fail('RUN_ENDED');
      return { state: { ...state, status: 'active', startedAt: state.startedAt ?? now() }, value: null };
    });
    return this.view(id);
  }
  async operate(id, body, control) {
    this.checkId(id);
    if (this.commanding || this.settling || this.ending) throw fail('TURN_IN_PROGRESS');
    this.commanding = true;
    try {
      const before = await this.engine.state(id), previous = before.phase2b.turns.find(t => t.key === body?.key);
      if (!previous) {
        const view = await this.engine.view(id), run = await this.runState();
        const allowed = availability(view, run, this.engine.config);
        const reason = control ? allowed.controlReason : allowed.reason;
        if (reason) {
          if (['BUDGET_LIMIT', 'LLM_CALL_LIMIT'].includes(reason)) {
            this.commanding = false;
            await this.finish(id, { key: 'limit-block-stop' }, reason);
          }
          throw fail(reason);
        }
      }
      await (control ? this.engine.controlDiscovery(id, body) : this.engine.submit(id, body));
      const state = await this.engine.state(id), turn = state.phase2b.turns.find(t => t.key === body.key);
      if (!previous) await this.engine.snapshot(id, turn.id, 'before', before);
      const settling = this.engine.idle().then(async () => {
        await this.engine.snapshot(id, turn.id, 'after');
        await this.engine.observe('snapshot:diagnostics', async () => {
          const file = path.join(this.engine.root, 'turns', turn.id, 'diagnostics.json');
          try { await freshJson(file, await this.diagnostics(id)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        });
        const final = await this.engine.view(id);
        const reason = final.session.phase2b.discovery.stop?.reason ?? humanLimitReason(final, { ...this.engine.config, maxTurns: undefined });
        if (['BUDGET_LIMIT', 'LLM_CALL_LIMIT'].includes(reason)) await this.finish(id, { key: 'financial-stop' }, reason);
      }).catch(async e => {
        this.backgroundError = /^[A-Z_]+$/.test(e.code ?? '') ? e.code : 'DIAGNOSTIC_ERROR';
        await this.lifecycle.transact(RUN_ID, state => ({ state: { ...state, status: 'ended',
          endedAt: state.endedAt ?? now(), endReason: state.endReason ?? 'DIAGNOSTIC_ERROR' }, value: null }));
      }).finally(() => { this.settling = null; });
      this.settling = settling;
    } finally { this.commanding = false; }
    return this.view(id);
  }
  submit(id, body) { return this.operate(id, body, false); }
  controlDiscovery(id, body) { return this.operate(id, body, true); }
  async diagnostics(id) {
    this.checkId(id);
    const diagnostic = await this.engine.diagnostics(id);
    return { ...diagnostic, diagnosticVersion: 'perspective-discovery-human-export-1', versions,
      scopeHash: this.engine.authorizationScopeHash ?? null,
      configuration: this.engine.config, browserRun: await this.runState(), observationFailures: [...this.engine.observationFailures],
      controlEvents: diagnostic.session.phase2b.turns.filter(t => t.kind === 'discovery_control') };
  }
  async writeReport(name, value) {
    return this.engine.observe(`export:${name}`, async () => {
      const file = path.join(this.engine.root, 'browser-finish', `${name}.json`);
      try { await freshJson(file, value); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      return true;
    });
  }
  async finish(id, body, reason = 'USER_ENDED') {
    this.checkId(id); if (!keyValid(body?.key)) throw fail('INVALID_KEY');
    if (this.commanding) throw fail('TURN_IN_PROGRESS');
    if (this.ending) return this.ending;
    this.ending = (async () => {
      await this.lifecycle.transact(RUN_ID, state => ({ state: { ...state, status: 'ended',
        endedAt: state.endedAt ?? now(), endReason: state.endReason ?? reason }, value: null }));
      await this.engine.idle();
      const run = await this.runState();
      if (['USER_ENDED', 'BUDGET_LIMIT', 'LLM_CALL_LIMIT', 'TURN_LIMIT'].includes(run.endReason)) {
        await this.store.transact(id, state => {
          if (!state.phase2b.discovery.stop) state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery,
            { key: 'human-experiment-stop', type: 'stop', reason: run.endReason }, { messages: state.messages }).memory;
          return { state, value: null };
        });
      }
      if (!run.exportSaved) {
        const exported = await this.diagnostics(id), s = exported.session;
        const files = { export: exported, transcript: s.messages,
          summary: { versions, endReason: run.endReason, counters: exported.counters, totals: exported.totals,
            roleTotals: exported.roleTotals, cycles: exported.discovery.cycles, questions: exported.discovery.questions,
            perspectives: exported.discovery.items, observationFailures: exported.observationFailures }, stop: run };
        let saved = true;
        for (const [name, value] of Object.entries(files)) saved = Boolean(await this.writeReport(name, value)) && saved;
        await this.lifecycle.transact(RUN_ID, state => ({ state: { ...state, exportSaved: saved }, value: null }));
      }
      return this.view(id);
    })();
    try { return await this.ending; } finally { this.ending = null; }
  }
  async idle() { await this.engine.idle(); if (this.settling) await this.settling; }
}
