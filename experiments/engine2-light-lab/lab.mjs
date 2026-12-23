import fs from 'node:fs/promises';
import path from 'node:path';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { CallLedger } from '../engine2-light-phase2b/transport.mjs';
import { HumanDiscoveryEngine, HumanDiscoverySession, liveAdapter } from '../engine2-light-perspective-discovery/human.mjs';
import { freshJson } from '../engine2-light-perspective-discovery/config.mjs';
import { configuration, versions, hash, fail } from './config.mjs';

const LEDGER_ID = `light_${hash('phase2b-call-ledger')}`;
const OBSERVATIONS_ID = `light_${hash('lab-observation-failures')}`;
const KEY = /^[a-zA-Z0-9_-]{8,100}$/;

class LabEngine extends HumanDiscoveryEngine {
  constructor(options) { super(options); this.observationLog = new FileSessionStore(path.join(this.root, 'observations')); }
  async observe(operation, action) {
    try { return await action(); }
    catch (error) {
      const failure = { operation, code: /^[A-Z_]+$/.test(error.code ?? '') ? error.code : 'OBSERVATION_FAILED' };
      this.observationFailures.push(failure);
      try { await this.observationLog.transact(OBSERVATIONS_ID, old => ({ state: { failures: [...(old?.failures ?? []), failure] }, value: null })); }
      catch { this.observationFailures.push({ operation: 'observation-log', code: 'OBSERVATION_LOG_FAILED' }); }
      return false;
    }
  }
  async initialize() {
    this.observationFailures = (await this.observationLog.read(OBSERVATIONS_ID))?.failures ?? [];
    await super.initialize();
  }
}

class LabSession extends HumanDiscoverySession {
  constructor(lab, id) {
    super(lab.engine, id); this.lab = lab;
    // Reuse lifecycle/export logic, but give each conversation its own durable namespace.
    this.lifecycle = new FileSessionStore(path.join(lab.root, 'browser', id));
  }
  async operate(id, body, control) {
    if (this.lab.active) throw fail('TURN_IN_PROGRESS');
    this.lab.active = id;
    try { return await super.operate(id, body, control); }
    finally {
      this.idle().catch(() => {}).finally(() => { if (this.lab.active === id) this.lab.active = null; });
    }
  }
  async view(id) {
    const view = await super.view(id), budget = await this.lab.budget();
    const blocked = budget.blocked || (this.lab.active && this.lab.active !== id ? 'TURN_IN_PROGRESS' : null);
    if (blocked) view.continuation = { canSend: false, canControl: false, reason: blocked, controlReason: blocked };
    return { ...view, lab: { budget }, versions };
  }
  async diagnostics(id) {
    const diagnostic = await super.diagnostics(id), wireResponses = {};
    for (const call of diagnostic.calls) {
      try { wireResponses[call.id] = JSON.parse(await fs.readFile(path.join(this.lab.root, 'wire', `${call.id}.json`), 'utf8')); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    return { ...diagnostic, wireResponses, lab: { scopeHash: this.lab.scopeHash, budget: await this.lab.budget() } };
  }
  async writeReport(name, value) {
    return this.engine.observe(`export:${name}`, async () => {
      const file = path.join(this.lab.root, 'exports', this.id, `${name}.json`);
      try { await freshJson(file, value); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
      return true;
    });
  }
}

export class Lab {
  constructor({ root, budgetCents, scopeHash, adapter, apiKey }) {
    if (!Number.isSafeInteger(budgetCents) || budgetCents <= 0) throw fail('INVALID_BUDGET');
    this.root = root; this.scopeHash = scopeHash; this.budgetCents = budgetCents; this.sessions = new Map(); this.opening = new Map(); this.active = null;
    this.engine = new LabEngine({ root, config: configuration(), adapter });
    // The existing ledger atomically checks total USD across ALL sessions and per-session role/call limits.
    this.engine.ledger = new CallLedger(new FileSessionStore(path.join(root, 'control')),
      { ...this.engine.config, limits: { ...this.engine.config.limits, totalUsd: budgetCents / 100 } });
    this.engine.authorizationScopeHash = scopeHash;
    if (!adapter) this.engine.adapter = liveAdapter(this.engine, apiKey);
  }
  async initialize() {
    const marker = path.join(this.root, 'ledger-initialized.json');
    const present = await fs.stat(marker).then(() => true, e => { if (e.code !== 'ENOENT') throw e; return false; });
    const ledger = this.engine.ledger;
    if (present && !await ledger.store.read(LEDGER_ID)) throw fail('LAB_COST_LEDGER_MISSING');
    if (!present) {
      await ledger.store.transact(LEDGER_ID, old => ({ state: old ?? { calls: [] }, value: null }));
      await fs.writeFile(marker, JSON.stringify({ version: 'lab-cost-ledger-1' }), { flag: 'wx', mode: 0o600 });
    }
    // Do not let the base ledger silently treat a removed cost file as an empty budget.
    const all = ledger.all.bind(ledger);
    ledger.all = async () => { if (!await ledger.store.read(LEDGER_ID)) throw fail('LAB_COST_LEDGER_MISSING'); return all(); };
    const transact = ledger.store.transact.bind(ledger.store);
    ledger.store.transact = (id, change) => transact(id, old => {
      if (!old) throw fail('LAB_COST_LEDGER_MISSING'); return change(old);
    });
    await this.engine.initialize();
  }
  async budget() {
    const calls = (await this.engine.ledger.all()).filter(c => c.status !== 'blocked');
    const knownUsd = calls.reduce((n, c) => n + (c.billed?.usd ?? 0), 0);
    const reservedUnknownUsd = calls.reduce((n, c) => n + (c.billed ? 0 : c.reservationUsd), 0);
    const limitUsd = this.budgetCents / 100;
    return { knownUsd, reservedUnknownUsd, committedUsd: knownUsd + reservedUnknownUsd, limitUsd,
      remainingUsd: Math.max(0, limitUsd - knownUsd - reservedUnknownUsd), llmCalls: calls.length,
      blocked: calls.some(c => ['unknown', 'interrupted'].includes(c.status)) ? 'UNSETTLED_PREVIOUS_CALL'
        : knownUsd + reservedUnknownUsd >= limitUsd ? 'BUDGET_LIMIT' : null };
  }
  async session(id) {
    if (this.sessions.has(id)) return this.sessions.get(id);
    if (!this.opening.has(id)) this.opening.set(id, (async () => {
      await this.engine.state(id);
      const session = new LabSession(this, id); await session.initialize(); this.sessions.set(id, session);
      return session;
    })().finally(() => this.opening.delete(id)));
    return this.opening.get(id);
  }
  async create({ key }) {
    if (typeof key !== 'string' || !KEY.test(key) || key.length > 96) throw fail('INVALID_KEY');
    const view = await this.engine.create(`lab-${key}`);
    await this.engine.store.transact(view.session.id, state => {
      state.lab ??= { createdWith: { scopeHash: this.scopeHash, versions } };
      return { state, value: null };
    });
    return (await this.session(view.session.id)).view(view.session.id);
  }
  async list() {
    const result = [];
    for (const file of await fs.readdir(this.engine.store.root)) {
      if (!/^light_[a-f0-9]{64}\.json$/.test(file)) continue;
      const id = file.slice(0, -5), session = await this.session(id), state = await this.engine.state(id);
      result.push({ id, title: state.messages.find(m => m.role === 'user')?.text.slice(0, 90) ?? 'Nowa rozmowa',
        createdAt: state.createdAt, run: await session.runState() });
    }
    return result.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || a.id.localeCompare(b.id));
  }
  async perform(id, method, body) {
    const session = await this.session(id);
    if (['submit', 'controlDiscovery'].includes(method)) {
      const budget = await this.budget();
      const previous = (await this.engine.state(id)).phase2b.turns.some(t => t.key === body?.key);
      if (budget.blocked && !previous) throw fail(budget.blocked);
    }
    return session[method](id, body);
  }
  async close() { await this.engine.idle(); await Promise.all([...this.sessions.values()].map(s => s.idle())); }
}
