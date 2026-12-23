import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { ROOT, DATA_V3, configuration, preflight, digest, readJson, freshJson, fail } from './config.mjs';
import { PilotEngine, liveAdapter, sessionSummary } from './pilot.mjs';
import { HumanChatEngine, criticalTurnFailure } from './human.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { createServer } from '../engine2-light-phase2b/server.mjs';
import { DemoAdapter, unsettledCallBlocks } from '../engine2-light-phase2b/transport.mjs';

export const BROWSER_DATA = path.join(ROOT, 'data/live-perspectives-browser');
export const BROWSER_PREPARED = path.join(ROOT, 'prepared-perspectives-browser');
export const HUMAN_DATA = path.join(ROOT, 'data/human-chat-browser');
export const HUMAN_PREPARED = path.join(ROOT, 'prepared-human-browser');
const ORIGINAL_SCOPE = '61b91befecfe57198b3d5da6d98deac4a6cf054582ea3f6ce95be2208a93f0c8';
const RUN_ID = `light_${digest('natural-e2e-browser-lifecycle')}`;
const now = () => new Date().toISOString();

// Conversation availability is independent of question metadata, '?' and noncritical partial.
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

export async function browserPreflight() {
  const original = await readJson(path.join(ROOT, 'prepared-perspectives/experiment.json'));
  assert.equal(original.experimentScopeHash, ORIGINAL_SCOPE);
  assert.equal(digest(original.experiment), ORIGINAL_SCOPE);
  // Preserve the original scenario and evaluation. Only the operator transport changes.
  for (const [file, hash] of Object.entries(original.experiment.scenario.sourceHashes)) {
    assert.equal(digest(await fs.readFile(path.join(original.experiment.scenario.source, file), 'utf8')), hash);
  }
  const runtime = await preflight(BROWSER_DATA, 'live', 'v3');
  const sources = {};
  for (const file of ['browser.mjs', '../engine2-light-phase2b/public/app.js', '../engine2-light-phase2b/public/index.html', '../engine2-light-phase2b/public/style.css']) {
    sources[file] = digest(await fs.readFile(path.join(ROOT, file), 'utf8'));
  }
  const manifest = { version: 'natural-e2e-browser-1', runtime, sources, originalExperimentScope: ORIGINAL_SCOPE,
    scenario: { ...original.experiment.scenario,
      delivery: 'Fixed historical messages and prescribed continue/explore decisions; enforced only by the Fixed Replay adapter.',
      limitation: 'Scripted disclosure is not a natural adaptive user study.' },
    evaluation: original.experiment.evaluation, comparison: original.experiment.comparison,
    policy: { ...original.experiment.policy, operator: 'Fixed Replay in Phase 2B UI, using PilotEngine and the shared ChatEngine core.',
      lifecycle: 'Explicit Start in browser before sending; durable Finish; no automatic retry or paid restart.',
      priorCli: 'Preserved; refuse browser LIVE if the CLI has any messages, turns, or call entries.',
      finalization: 'Finish button, ninth user message, runtime failure, turn limit or server shutdown; readiness remains a human decision.' } };
  return { manifest, scopeHash: digest(manifest), reservationSumUsd: runtime.reservationSumUsd };
}
export function browserApproval(spec, approved = false) {
  return { version: 'natural-e2e-browser-approval-1', approved, scopeHash: spec.scopeHash,
    maxUsd: 1.08, maxCalls: 24, maxTurns: 12, dataRoot: BROWSER_DATA };
}
export function checkBrowserApproval(approval, spec) {
  try { assert.deepEqual(approval, browserApproval(spec, true)); }
  catch { throw fail('APPROVAL_REQUIRED_OR_MISMATCH'); }
}
export async function assertCliUnused() {
  for (const subdir of ['sessions', 'control']) {
    const files = await fs.readdir(path.join(DATA_V3, subdir)).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    for (const file of files.filter(f => f.endsWith('.json'))) {
      const state = await readJson(path.join(DATA_V3, subdir, file));
      if (state.messages?.length || state.phase2b?.turns?.length || state.calls?.length) throw fail('PRIOR_CLI_RUN_NOT_EMPTY');
    }
  }
}

// HTTP/lifecycle adapter only. All interpretation, admission and accounting stay in PilotEngine.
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
    if (!reason && offer) reason = 'PERSPECTIVE_DECISION_REQUIRED';
    return { canSend: reason === null, reason, requiredChoice: offer ? 'any' : null };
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

export async function humanBrowserPreflight(root = HUMAN_DATA, mode = 'live') {
  const runtime = await preflight(root, mode, 'v3'), sources = {};
  for (const file of ['browser.mjs', 'human.mjs', '../engine2-light-phase2b/public/app.js',
    '../engine2-light-phase2b/public/index.html', '../engine2-light-phase2b/public/style.css']) {
    sources[file] = digest(await fs.readFile(path.join(ROOT, file), 'utf8'));
  }
  const manifest = { version: 'human-chat-browser-1', runtime, sources,
    policy: { interaction: 'human', scenario: null, reliability: 'observational',
      limits: 'Unchanged ledger and session limits; no historical message ceiling.' } };
  return { manifest, scopeHash: digest(manifest) };
}
export function humanBrowserApproval(spec, approved = false) {
  return { version: 'human-chat-browser-approval-1', approved, scopeHash: spec.scopeHash,
    maxUsd: 1.08, maxCalls: 24, maxTurns: 12, dataRoot: HUMAN_DATA };
}
export async function openHumanChat({ mode = 'mock', root, approval, apiKey, adapter } = {}) {
  if (!['mock', 'live'].includes(mode)) throw fail('INVALID_MODE');
  if (mode === 'live') {
    if (root || adapter) throw fail('LIVE_OVERRIDE_FORBIDDEN');
    const spec = await humanBrowserPreflight();
    try { assert.deepEqual(approval, humanBrowserApproval(spec, true)); }
    catch { throw fail('APPROVAL_REQUIRED_OR_MISMATCH'); }
    if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
    root = HUMAN_DATA;
    // Never reuse or reopen an approved run, including the historical browser LIVE.
    await fs.mkdir(path.dirname(root), { recursive: true }); await fs.mkdir(root, { mode: 0o700 });
    await freshJson(path.join(root, 'human-manifest.json'), spec);
    await freshJson(path.join(root, 'manifest.json'), spec.manifest.runtime);
    await freshJson(path.join(root, 'approval.json'), approval);
  } else {
    root ??= path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'human-browser-demo-')), 'session');
    await fs.mkdir(root, { recursive: true });
    const spec = await humanBrowserPreflight(root, 'mock');
    await freshJson(path.join(root, 'human-manifest.json'), spec);
    await freshJson(path.join(root, 'manifest.json'), spec.manifest.runtime);
  }
  const engine = new HumanChatEngine({ root, config: configuration(mode, 'v3'), adapter });
  await fs.mkdir(path.join(root, 'wire'));
  engine.adapter = adapter ?? (mode === 'live' ? liveAdapter(engine, apiKey, engine.observe.bind(engine)) : new DemoAdapter());
  await engine.initialize();
  const view = await engine.create();
  const browser = new HumanBrowserSession(engine, view.session.id); await browser.initialize();
  return browser;
}

export async function openBrowserPilot({ mode = 'mock', root, approval, apiKey, adapter } = {}) {
  let scenario;
  if (mode === 'live') {
    if (root || adapter) throw fail('LIVE_OVERRIDE_FORBIDDEN');
    const spec = await browserPreflight();
    checkBrowserApproval(approval, spec);
    await assertCliUnused();
    if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
    root = BROWSER_DATA; scenario = spec.manifest.scenario;
    // Exclusive directory prevents a second experiment or paid restart.
    await fs.mkdir(path.dirname(root), { recursive: true }); await fs.mkdir(root, { mode: 0o700 });
    await freshJson(path.join(root, 'browser-manifest.json'), spec);
    await freshJson(path.join(root, 'manifest.json'), spec.manifest.runtime);
    await freshJson(path.join(root, 'approval.json'), approval);
  } else {
    if (mode !== 'mock') throw fail('INVALID_MODE');
    root ??= path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'natural-browser-demo-')), 'session');
    await fs.mkdir(root, { recursive: true });
    const original = await readJson(path.join(ROOT, 'prepared-perspectives/experiment.json'));
    scenario = original.experiment.scenario;
    await freshJson(path.join(root, 'manifest.json'), await preflight(root, 'mock', 'v3'));
  }
  const engine = new PilotEngine({ root, config: configuration(mode, 'v3'), adapter });
  await fs.mkdir(path.join(root, 'wire'));
  engine.adapter = adapter ?? (mode === 'live' ? liveAdapter(engine, apiKey) : new DemoAdapter());
  await engine.initialize();
  const v = await engine.create();
  const browser = new BrowserPilot(engine, v.session.id, scenario); await browser.initialize();
  return browser;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const fixedReplay = args.includes('--fixed-replay');
  if (command === 'prepare') {
    if (!fixedReplay) {
      const spec = await humanBrowserPreflight();
      try { await fs.lstat(HUMAN_DATA); throw fail('RUN_ALREADY_EXISTS'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      await fs.mkdir(HUMAN_PREPARED, { mode: 0o700 });
      await freshJson(path.join(HUMAN_PREPARED, 'preflight.json'), spec);
      await freshJson(path.join(HUMAN_PREPARED, 'approval.NOT-APPROVED.json'), humanBrowserApproval(spec));
      console.log(JSON.stringify({ scopeHash: spec.scopeHash, approved: false }, null, 2)); return;
    }
    await assertCliUnused();
    const spec = await browserPreflight();
    try { await fs.lstat(BROWSER_DATA); throw fail('RUN_ALREADY_EXISTS'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await fs.mkdir(BROWSER_PREPARED, { mode: 0o700 });
    await freshJson(path.join(BROWSER_PREPARED, 'preflight.json'), spec);
    await freshJson(path.join(BROWSER_PREPARED, 'approval.NOT-APPROVED.json'), browserApproval(spec));
    console.log(JSON.stringify({ scopeHash: spec.scopeHash, maxUsd: 1.08, reservationSumUsd: spec.reservationSumUsd, approved: false }, null, 2)); return;
  }
  if (!['demo', 'live'].includes(command)) throw fail('USE_PREPARE_DEMO_OR_LIVE');
  const fixture = option('--fixture');
  if (fixture && (command !== 'demo' || !['partial-advice', 'human-diagnostics'].includes(fixture))) throw fail('DEMO_FIXTURE_ONLY');
  const port = Number(option('--port') ?? 5189);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw fail('INVALID_PORT');
  const browser = await (fixedReplay ? openBrowserPilot : openHumanChat)({ mode: command === 'live' ? 'live' : 'mock',
    adapter: fixture === 'partial-advice' ? await (await import('./fixtures/partial-advice.mjs')).partialAdviceAdapter()
      : fixture === 'human-diagnostics' ? (await import('./fixtures/human-diagnostics.mjs')).humanDiagnosticsAdapter() : undefined,
    approval: command === 'live' ? await readJson(option('--approval') ?? path.join(fixedReplay ? BROWSER_PREPARED : HUMAN_PREPARED, 'approval.APPROVED.json')) : undefined,
    apiKey: command === 'live' ? process.env.OPENAI_API_KEY : undefined });
  const server = createServer(browser);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  console.log(`${fixedReplay ? 'Fixed Replay' : 'Human Chat'} v3 ${command === 'live' ? 'LIVE' : 'DEMO'}: http://127.0.0.1:${port}/\nDane: ${browser.engine.root}\nBrak wywołań modelu przed Rozpocznij i Wyślij w przeglądarce.`);
  let closing = false;
  const close = async () => {
    if (closing) return; closing = true;
    server.close(); server.closeIdleConnections();
    try { await browser.finish(browser.id, { key: 'server-stop' }, 'SERVER_STOPPED'); }
    catch { console.error('BROWSER_FINALIZATION_FAILED'); process.exitCode = 1; }
    finally { if (browser.backgroundError) process.exitCode = 1; }
  };
  process.once('SIGINT', close); process.once('SIGTERM', close);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(/^[A-Z_]+$/.test(error.code ?? '') ? error.code : 'BROWSER_PILOT_START_FAILED'); process.exitCode = 1; });
}
