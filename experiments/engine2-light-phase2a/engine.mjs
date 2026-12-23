import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { buildAdmissionRecovery } from '../../src/engine2-light/classifier.mjs';
import { buildFacilitatorRequest, matrix } from './facilitator.mjs';
import { CallLedger, paidCall, safeCode } from './transport.mjs';
import { digest, fail, VERSION_2A } from './config.mjs';

const OWNER = 'phase2a-local';
const terminal = new Set(['completed', 'partial', 'failed', 'interrupted']);
const now = () => new Date().toISOString();
export class ChatEngine {
  constructor({ root, config, adapter }) {
    Object.assign(this, { root, config, adapter });
    this.store = new FileSessionStore(path.join(root, 'sessions'));
    this.ledger = new CallLedger(new FileSessionStore(path.join(root, 'control')), config);
    this.memory = new LightMemoryService({ store: this.store });
    this.jobs = new Map();
  }
  async initialize() {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    // A data directory belongs to one explicit configuration, never silently change models/prices.
    const file = path.join(this.root, 'configuration.json');
    try { await fs.writeFile(file, JSON.stringify(this.config, null, 2), { flag: 'wx', mode: 0o600 }); }
    catch (e) { if (e.code !== 'EEXIST') throw e;
      if (digest(JSON.parse(await fs.readFile(file, 'utf8'))) !== digest(this.config)) throw fail('DATA_CONFIG_MISMATCH'); }
    await this.ledger.interrupt();
    await fs.mkdir(this.store.root, { recursive: true, mode: 0o700 });
    for (const file of await fs.readdir(this.store.root)) {
      if (!/^light_[a-f0-9]{64}\.json$/.test(file)) continue;
      const id = file.slice(0, -5), state = await this.store.read(id);
      if (state?.phase2a?.version !== VERSION_2A) throw fail('FOREIGN_SESSION');
      for (const turn of state.phase2a.turns.filter(t => !terminal.has(t.status))) {
        if (!turn.messageId) {
          const message = await this.memory.appendMessage({ sessionId: id, ownerId: OWNER,
            key: `user:${turn.id}`, role: 'user', text: turn.text });
          turn.messageId = message.id;
          await this.patchTurn(id, turn.id, { messageId: message.id });
        }
        // Replay only already-persisted responses. Never a model call on boot or GET/reload.
        const attempt = turn.messageId && state.classifications[turn.messageId];
        if (attempt?.status === 'response_saved') await this.memory.commitSavedResponse({ sessionId: id, ownerId: OWNER, messageId: turn.messageId });
        const call = (await this.ledger.all()).find(c => c.turnId === turn.id && c.role === 'facilitator' && c.status === 'completed');
        if (call?.raw?.trim()) {
          await this.memory.appendMessage({ sessionId: id, ownerId: OWNER, key: `assistant:${turn.id}`, role: 'assistant', text: call.raw });
          await this.patchTurn(id, turn.id, { status: 'partial', facilitatorStatus: 'completed',
            error: 'RESPONSE_RECOVERED_AFTER_RESTART', finishedAt: now() });
        } else {
          await this.store.transact(id, current => {
            const t = current.phase2a.turns.find(t => t.id === turn.id);
            t.status = 'interrupted'; t.error = 'PROCESS_INTERRUPTED'; t.finishedAt = now();
            const a = current.classifications[t.messageId];
            if (a?.status === 'processing') {
              a.status = 'failed'; a.finishedAt = now(); a.diagnostics = { errors: [{ code: 'PROCESS_INTERRUPTED', path: '' }], completenessVerified: false };
            }
            if (!a) current.classifications[t.messageId] = { id: randomUUID(), messageId: t.messageId,
              version: current.version, status: 'failed', raw: null, finishedAt: now(),
              diagnostics: { errors: [{ code: 'INTERRUPTED_BEFORE_CLASSIFICATION', path: '' }], completenessVerified: false } };
            t.classifierStatus = current.classifications[t.messageId].status;
            if (t.facilitatorStatus === 'processing') t.facilitatorStatus = 'interrupted';
            else if (t.facilitatorStatus === 'not_started') t.facilitatorStatus = 'skipped';
            return { state: current, value: null };
          });
        }
      }
    }
  }
  async create(key) {
    if (!isKey(key)) throw fail('INVALID_KEY');
    const state = await this.memory.createSession({ ownerId: OWNER, key });
    await this.store.transact(state.id, current => {
      current.phase2a ??= { version: VERSION_2A, config: this.config, turns: [] };
      return { state: current, value: null };
    });
    return this.view(state.id);
  }
  async state(id) {
    const state = await this.memory.getSession({ sessionId: id, ownerId: OWNER });
    if (state.phase2a?.version !== VERSION_2A) throw fail('FOREIGN_SESSION');
    return state;
  }
  async patchTurn(sessionId, turnId, patch) {
    return this.store.transact(sessionId, state => {
      Object.assign(state.phase2a.turns.find(t => t.id === turnId), patch);
      return { state, value: null };
    });
  }
  async submit(sessionId, { key, text }) {
    if (!isKey(key) || typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > this.config.limits.messageBytes) throw fail('INVALID_MESSAGE');
    await this.state(sessionId);
    const claim = await this.store.transact(sessionId, state => {
      const previous = state.phase2a.turns.find(t => t.key === key);
      if (previous) {
        if (previous.text !== text) throw fail('IDEMPOTENCY_CONFLICT');
        return { state, value: { previous: true }, write: false };
      }
      if (state.phase2a.turns.some(t => !terminal.has(t.status))) throw fail('TURN_IN_PROGRESS');
      const turn = { id: randomUUID(), key, text, status: 'saving', createdAt: now(),
        classifierStatus: 'not_started', facilitatorStatus: 'not_started', error: null };
      state.phase2a.turns.push(turn);
      return { state, value: { turn } };
    });
    if (!claim.previous) {
      const turn = claim.turn;
      // The synchronous prefix ensures the user message is durable before POST is acknowledged.
      try {
        const message = await this.memory.appendMessage({ sessionId, ownerId: OWNER, key: `user:${turn.id}`, role: 'user', text });
        await this.patchTurn(sessionId, turn.id, { messageId: message.id, status: 'classifying', classifierStatus: 'processing' });
        const job = this.process(sessionId, turn, message).catch(async () => {
          await this.patchTurn(sessionId, turn.id, { status: 'interrupted', error: 'STORAGE_OR_PROCESS_ERROR', finishedAt: now() });
        }).finally(() => this.jobs.delete(turn.id));
        this.jobs.set(turn.id, job);
      } catch (e) {
        await this.patchTurn(sessionId, turn.id, { status: 'failed', error: 'MESSAGE_SAVE_FAILED', finishedAt: now() });
        throw fail('MESSAGE_SAVE_FAILED');
      }
    }
    return this.view(sessionId);
  }
  async process(sessionId, turn, message) {
    const generate = (role, request, signal) => paidCall({ ledger: this.ledger, adapter: this.adapter, config: this.config,
      sessionId, turnId: turn.id, role, request, signal });
    const service = new LightMemoryService({ store: this.store,
      provider: { generate: (request, { signal }) => generate('classifier', request, signal) },
      limits: { timeoutMs: this.config.limits.timeoutMs + 5000, maxContextBytes: this.config.limits.maxRequestBytes,
        maxResponseBytes: this.config.limits.maxResponseBytes } });
    const attempt = await service.analyzeMessage({ sessionId, ownerId: OWNER, messageId: message.id });
    await this.patchTurn(sessionId, turn.id, { classifierStatus: attempt.status });
    if (!['completed', 'partial'].includes(attempt.status)) {
      const call = (await this.ledger.all()).find(c => c.turnId === turn.id && c.role === 'classifier');
      await this.patchTurn(sessionId, turn.id, { status: 'failed', facilitatorStatus: 'skipped',
        error: call?.error || attempt.diagnostics?.errors?.[0]?.code || 'CLASSIFIER_FAILED', finishedAt: now() });
      return;
    }
    await this.patchTurn(sessionId, turn.id, { status: 'facilitating', facilitatorStatus: 'processing' });
    const request = buildFacilitatorRequest(await this.state(sessionId), message, attempt);
    let result;
    try { result = await generate('facilitator', request); }
    catch (error) {
      await this.patchTurn(sessionId, turn.id, { status: 'failed', facilitatorStatus: 'failed', error: safeCode(error), finishedAt: now() });
      return;
    }
    // Assistant message only: deliberately never call analyzeMessage on it.
    await this.memory.appendMessage({ sessionId, ownerId: OWNER, key: `assistant:${turn.id}`, role: 'assistant', text: result.content });
    await this.patchTurn(sessionId, turn.id, { status: attempt.status === 'partial' ? 'partial' : 'completed',
      facilitatorStatus: 'completed', finishedAt: now() });
  }
  async idle() { await Promise.all([...this.jobs.values()]); }
  async view(id) {
    const state = await this.state(id), calls = (await this.ledger.all()).filter(c => c.sessionId === id);
    const latest = state.messages.filter(m => m.role === 'user').at(-1);
    const admissionRecovery = buildAdmissionRecovery(state, { seq: (latest?.seq ?? 0) + 1 });
    const totals = entries => ({ knownUsd: entries.reduce((s, c) => s + (c.billed?.usd ?? 0), 0),
      reservedUnknownUsd: entries.filter(c => c.status !== 'blocked' && !c.billed).reduce((s, c) => s + c.reservationUsd, 0),
      calls: entries.filter(c => c.status !== 'blocked').length,
      inputTokens: entries.reduce((s, c) => s + (c.billed?.inputTokens ?? 0), 0),
      outputTokens: entries.reduce((s, c) => s + (c.billed?.outputTokens ?? 0), 0),
      reasoningTokens: entries.reduce((s, c) => s + (c.billed?.reasoningTokens ?? 0), 0) });
    return { version: VERSION_2A, session: state, activeMatrix: matrix(state),
      pending: state.records.filter(r => r.status === 'needs_clarification'), admissionRecovery,
      calls, totals: totals(calls), roleTotals: Object.fromEntries(['classifier', 'facilitator'].map(r => [r, totals(calls.filter(c => c.role === r))])),
      busy: state.phase2a.turns.some(t => !terminal.has(t.status)),
      note: 'Aktualność techniczna nie potwierdza kompletności ani poprawności semantycznej pamięci.' };
  }
  async diagnostics(id) {
    const view = await this.view(id);
    return { diagnosticVersion: 'phase2a-diagnostics-1', exportedAt: now(), ...view,
      classificationOperations: Object.values(view.session.classifications).map(a => ({ messageId: a.messageId,
        status: a.status, raw: a.raw, applied: view.session.changes.filter(c => c.sourceMessageId === a.messageId),
        rejected: a.diagnostics?.rejected ?? [], admission: a.diagnostics })) };
  }
}
function isKey(value) { return typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value); }
