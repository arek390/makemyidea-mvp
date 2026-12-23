import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { ROOT, HUMAN_DATA, HUMAN_PREPARED, configuration, preflight, digest, readJson, freshJson, fail } from './config.mjs';
import { liveAdapter, sessionSummary } from './report.mjs';
import { HumanChatEngine, criticalTurnFailure } from './human.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { createServer } from './server.mjs';
import { unsettledCallBlocks } from '../engine2-light-phase2b/transport.mjs';
export { HUMAN_DATA, HUMAN_PREPARED };
const RUN_ID = `light_${digest('natural-e2e-browser-lifecycle')}`;
const now = () => new Date().toISOString();

export function continuationState(view, run, settling = false) {
  const state = view.session, config = state.phase2b.config, limits = config.limits;
  const calls = view.calls.filter(c => c.status !== 'blocked');
  const decision = state.phase2b.perspectives?.offer
    && ['continue', 'explore'][state.phase2b.perspectives.decisions.length];
  let reason = run.status !== 'active' ? (run.status === 'ended' ? 'RUN_ENDED' : 'RUN_NOT_STARTED') : null;
  if (!reason && (view.busy || settling)) reason = 'TURN_IN_PROGRESS';
  if (!reason && !view.evaluationReliability.reliableForE2E) reason = 'E2E_UNRELIABLE_STOP';
  if (!reason && state.phase2b.turns.length >= config.maxTurns) reason = 'TURN_LIMIT';
  if (!reason && (calls.length >= limits.sessionCalls || calls.length >= limits.totalCalls
    || view.totals.knownUsd + view.totals.reservedUnknownUsd >= limits.sessionUsd
    || view.totals.knownUsd + view.totals.reservedUnknownUsd >= limits.totalUsd
    || ['classifier', 'facilitator'].some(role => view.roleTotals[role].knownUsd >= limits[`${role}Usd`]))) reason = 'BUDGET_LIMIT';
  if (!reason && decision) reason = 'PERSPECTIVE_DECISION_REQUIRED';
  return { canSend: reason === null, reason, requiredChoice: decision || null };
}

export class BrowserPilot {
  constructor(engine, id, scenario) {
    Object.assign(this, { engine, id, scenario, store: engine.store });
    this.config = { ...engine.config, browserPilot: { sessionId: id, explicitStart: true, interaction: 'fixed-replay' } };
    this.lifecycle = new FileSessionStore(path.join(engine.root, 'browser'));
    this.settling = null; this.commanding = false; this.ending = null;
  }
  async initialize() {
    await this.lifecycle.transact(RUN_ID, state => ({ state: state ?? {
      status: 'awaiting_start', startedAt: null, endedAt: null, endReason: null, exportSaved: false,
    }, value: null }));
  }
  checkId(id) { if (id !== this.id) throw fail('SESSION_NOT_FOUND'); }
  async state(id) { this.checkId(id); return this.engine.state(id); }
  async runState() { return this.lifecycle.read(RUN_ID); }
  availability(view, run, settling = false) { return continuationState(view, run, settling); }
  validateOperation(state, body, choice) {
    if (choice) {
      if (body.choice !== ['continue', 'explore'][state.phase2b.perspectives.decisions.length]) throw fail('CONTROL_ORDER_MISMATCH');
    } else {
      const ordinal = state.messages.filter(m => m.role === 'user').length;
      const expected = this.scenario.messages[ordinal];
      if (!expected) throw fail('SCENARIO_COMPLETE');
      if (typeof body.text !== 'string' || body.text.trim() !== expected.text.trim()) throw fail('SCENARIO_MESSAGE_MISMATCH');
    }
  }
  completionReason(view) {
    if (!view.evaluationReliability.reliableForE2E) return 'E2E_UNRELIABLE_STOP';
    if (view.session.messages.filter(m => m.role === 'user').length >= this.scenario.messages.length) return 'SCENARIO_COMPLETE';
    if (view.session.phase2b.turns.length >= this.engine.config.maxTurns) return 'TURN_LIMIT';
    return null;
  }
  async turnSnapshot(turn) { return readJson(path.join(this.engine.root, 'turns', turn.id, 'after.json')); }
  async writeReport(file, value) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    // A failed finalization may be retried without replacing evidence or calling a model.
    try { await freshJson(file, value); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    return true;
  }
  async view(id) {
    this.checkId(id);
    const view = await this.engine.view(id);
    const run = await this.runState();
    return { ...view, busy: view.busy || Boolean(this.settling), browserRun: run,
      continuation: this.availability(view, run, Boolean(this.settling)) };
  }
  async diagnostics(id) {
    this.checkId(id);
    return { ...await this.engine.diagnostics(id), browserRun: await this.runState() };
  }
  async create() { throw fail('SINGLE_SESSION_ONLY'); }
  async start(id, body) {
    this.checkId(id);
    if (!body?.key || typeof body.key !== 'string') throw fail('INVALID_KEY');
    await this.lifecycle.transact(RUN_ID, state => {
      if (state.status === 'ended') throw fail('RUN_ENDED');
      return { state: { ...state, status: 'active', startedAt: state.startedAt ?? now() }, value: null };
    });
    return this.view(id);
  }
  async operate(id, body, choice) {
    this.checkId(id);
    if (this.commanding || this.settling || this.ending) throw fail('TURN_IN_PROGRESS');
    this.commanding = true;
    try {
      const run = await this.runState();
      if (run.status !== 'active') throw fail(run.status === 'ended' ? 'RUN_ENDED' : 'RUN_NOT_STARTED');
      const state = await this.engine.state(id);
      const previous = state.phase2b.turns.some(t => t.key === body.key);
      if (!previous) {
        const availability = this.availability(await this.engine.view(id), run);
        if (availability.reason && !(choice && availability.reason === 'PERSPECTIVE_DECISION_REQUIRED')) throw fail(availability.reason);
        this.validateOperation(state, body, choice);
      }
      await (choice ? this.engine.choosePerspective(id, body) : this.engine.submit(id, body));
      // No generation on GET/reload. This only observes the already-started job.
      this.settling = this.engine.idle().then(async () => {
        const v = await this.engine.view(id);
        const reason = this.completionReason(v);
        if (reason) await this.finish(id, { key: 'runtime-stop' }, reason);
      }).catch(async error => {
        this.backgroundError = error;
        await this.lifecycle.transact(RUN_ID, state => ({ state: { ...state, status: 'ended',
          endedAt: state.endedAt ?? now(), endReason: state.endReason ?? 'DIAGNOSTIC_ERROR' }, value: null }));
      }).finally(() => { this.settling = null; });
      return this.view(id);
    } finally { this.commanding = false; }
  }
  submit(id, body) { return this.operate(id, body, false); }
  choosePerspective(id, body) { return this.operate(id, body, true); }
  async finish(id, body, reason = 'USER_ENDED') {
    this.checkId(id);
    if (!body?.key || typeof body.key !== 'string') throw fail('INVALID_KEY');
    if (this.commanding) throw fail('TURN_IN_PROGRESS');
    if (this.ending) return this.ending;
    this.ending = (async () => {
      await this.lifecycle.transact(RUN_ID, state => ({ state: {
        ...state, status: 'ended', endedAt: state.endedAt ?? now(), endReason: state.endReason ?? reason,
      }, value: null }));
      await this.engine.idle();
      const run = await this.runState();
      if (!run.exportSaved) {
        const summary = await sessionSummary(this.engine, id);
        const transcript = [];
        for (const turn of summary.turns) {
          const after = await this.turnSnapshot(turn);
          turn.perspectives = after?.phase2b.perspectives ?? null;
          if (!after) turn.snapshotUnavailable = true;
          const source = after ?? await this.engine.state(id);
          const original = source.phase2b.turns.find(t => t.id === turn.id);
          transcript.push({ turnId: turn.id, kind: original.kind ?? 'message', user: original.text ?? null,
            choice: original.choice ?? null, offerId: original.offerId ?? null,
            assistant: source.messages.find(m => m.id === original.assistantMessageId)?.text ?? null });
        }
        const out = path.join(this.engine.root, 'browser-finish');
        let exported = true;
        for (const [name, value] of Object.entries({ summary: { ...summary, endReason: run.endReason },
          export: await this.diagnostics(id), transcript, stop: run })) {
          const file = path.join(out, `${name}.json`);
          exported = Boolean(await this.writeReport(file, value)) && exported;
        }
        await this.lifecycle.transact(RUN_ID, state => ({ state: { ...state, exportSaved: exported }, value: null }));
      }
      return this.view(id);
    })();
    try { return await this.ending; } finally { this.ending = null; }
  }
  async idle() {
    await this.engine.idle();
    if (this.settling) await this.settling;
    if (this.backgroundError) throw this.backgroundError;
  }
}

// Lifecycle and HTTP transport are shared; scenario rules belong only to BrowserPilot.
export class HumanBrowserSession extends BrowserPilot {
  constructor(engine, id) {
    super(engine, id, null);
    this.config.browserPilot.interaction = 'human';
  }
  availability(view, run, settling = false) {
    const state = view.session, limits = this.engine.config.limits;
    const calls = view.calls.filter(c => c.status !== 'blocked');
    const offer = state.phase2b.perspectives?.offer;
    let reason = run.status !== 'active' ? (run.status === 'ended' ? 'RUN_ENDED' : 'RUN_NOT_STARTED') : null;
    if (!reason && (view.busy || settling)) reason = 'TURN_IN_PROGRESS';
    if (!reason && criticalTurnFailure(state)) reason = 'CRITICAL_RUNTIME_STOP';
    if (!reason && calls.some(c => unsettledCallBlocks(c, this.engine.config))) reason = 'UNSETTLED_PREVIOUS_CALL';
    if (!reason && state.phase2b.turns.length >= this.engine.config.maxTurns) reason = 'TURN_LIMIT';
    if (!reason && (calls.length >= limits.sessionCalls || calls.length >= limits.totalCalls
      || view.totals.knownUsd + view.totals.reservedUnknownUsd >= limits.sessionUsd
      || view.totals.knownUsd + view.totals.reservedUnknownUsd >= limits.totalUsd
      || ['classifier', 'facilitator'].some(role => view.roleTotals[role].knownUsd >= limits[`${role}Usd`]))) reason = 'BUDGET_LIMIT';
    if (!reason && offer && (!offer.id || offer.fromId !== state.phase2b.perspectives.activeId
      || offer.targetId === offer.fromId || !state.phase2b.perspectives.items.some(i => i.id === offer.targetId))) reason = 'INVALID_PERSPECTIVE_STATE';
    // Human may keep writing while an offer awaits an explicit button choice.
    return { canSend: reason === null, reason, requiredChoice: null };
  }
  // Input shape, offer identity and both choices are validated by the common core.
  validateOperation() {}
  completionReason(view) {
    if (criticalTurnFailure(view.session)) return 'CRITICAL_RUNTIME_STOP';
    if (view.session.phase2b.turns.length >= this.engine.config.maxTurns) return 'TURN_LIMIT';
    return null;
  }
  async turnSnapshot(turn) {
    return this.engine.observe('export:turn-snapshot', () => super.turnSnapshot(turn));
  }
  async writeReport(file, value) {
    return this.engine.observe(`export:${path.basename(file)}`, () => super.writeReport(file, value));
  }
}

export async function humanBrowserPreflight() { return preflight(); }
export function humanBrowserApproval(spec, approved = false) {
  return { version: 'human-chat-browser-approval-1', approved, scopeHash: spec.scopeHash,
    maxUsd: 2, maxCalls: 36, maxTurns: 12, dataRoot: HUMAN_DATA };
}
export async function openHumanChat({ approval, apiKey } = {}) {
  const spec = await humanBrowserPreflight();
  try { assert.deepEqual(approval, humanBrowserApproval(spec, true)); }
  catch { throw fail('APPROVAL_REQUIRED_OR_MISMATCH'); }
  if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
  // Exclusive creation is the one-session/one-run guard; never reopen old LIVE data.
  await fs.mkdir(path.dirname(HUMAN_DATA), { recursive: true });
  await fs.mkdir(HUMAN_DATA, { mode: 0o700 });
  await freshJson(path.join(HUMAN_DATA, 'human-manifest.json'), spec);
  await freshJson(path.join(HUMAN_DATA, 'manifest.json'), spec.manifest.runtime);
  await freshJson(path.join(HUMAN_DATA, 'approval.json'), approval);
  const engine = new HumanChatEngine({ root: HUMAN_DATA, config: configuration('live') });
  await fs.mkdir(path.join(HUMAN_DATA, 'wire'));
  engine.adapter = liveAdapter(engine, apiKey, engine.observe.bind(engine));
  await engine.initialize();
  const view = await engine.create();
  const browser = new HumanBrowserSession(engine, view.session.id);
  await browser.initialize();
  return browser;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command !== 'live') throw fail('USE_LIVE_AFTER_SEPARATE_APPROVAL');
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--approval', '--port'].includes(args[i]) || !args[i + 1] || options[args[i]] !== undefined) throw fail('INVALID_ARGUMENT');
    options[args[i]] = args[i + 1];
  }
  const port = Number(options['--port'] ?? 5190);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw fail('INVALID_PORT');
  const browser = await openHumanChat({
    approval: await readJson(options['--approval'] ?? path.join(HUMAN_PREPARED, 'approval.APPROVED.json')),
    apiKey: process.env.OPENAI_API_KEY,
  });
  const server = createServer(browser);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  console.log(`Human Chat v3 LIVE: http://127.0.0.1:${port}/\nDane: ${HUMAN_DATA}\nWywołania uruchamia dopiero Wyślij lub wybór perspektywy po Rozpocznij.`);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true; server.close(); server.closeIdleConnections();
    try { await browser.finish(browser.id, { key: 'server-stop' }, 'SERVER_STOPPED'); }
    catch { console.error('HUMAN_FINALIZATION_FAILED'); process.exitCode = 1; }
    finally { if (browser.backgroundError) process.exitCode = 1; }
  };
  process.once('SIGINT', close); process.once('SIGTERM', close);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(/^[A-Z_]+$/.test(error.code ?? '') ? error.code : 'HUMAN_START_FAILED'); process.exitCode = 1; });
}
