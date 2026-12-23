import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { buildAdmissionRecovery } from '../../src/engine2-light/classifier.mjs';
import { buildFacilitatorRequest, matrix, FACILITATOR_VERSION, FACILITATOR_VERSION_V3 } from './facilitator.mjs';
import { CallLedger, paidCall, safeCode } from './transport.mjs';
import { admitProblems, emptyProblems, readiness as legacyV2Readiness } from './problems.mjs';
import { emptyPerspectives, admitPerspective, applyPerspectiveChoice } from './perspectives.mjs';
import { digest, fail, VERSION_2B } from './config.mjs';
import { interactionCounts } from './accounting.mjs';
import { emptyDiscovery, discoveryView } from './discovery.mjs';
import { DISCOVERY_FACILITATOR_CONTRACT } from './discovery-facilitator.mjs';
import { DiscoveryRuntime, unfinishedDiscovery } from './discovery-runtime.mjs';

const OWNER = 'phase2b-local';
const terminal = new Set(['completed', 'partial', 'failed', 'interrupted']);
const now = () => new Date().toISOString();
export class ChatEngine {
  constructor({ root, config, adapter }) {
    if (![undefined, 'v2', 'v3', DISCOVERY_FACILITATOR_CONTRACT].includes(config.facilitatorContract)) throw fail('INVALID_FACILITATOR_CONTRACT');
    Object.assign(this, { root, config, adapter });
    this.store = new FileSessionStore(path.join(root, 'sessions'));
    this.ledger = new CallLedger(new FileSessionStore(path.join(root, 'control')), config);
    this.memory = new LightMemoryService({ store: this.store });
    this.jobs = new Map();
    this.discoveryRuntime = config.facilitatorContract === DISCOVERY_FACILITATOR_CONTRACT ? new DiscoveryRuntime(this) : null;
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
      if (state?.phase2b?.version !== VERSION_2B) throw fail('FOREIGN_SESSION');
      this.checkSessionContract(state);
      if (this.discoveryRuntime) { await this.discoveryRuntime.recover(id); continue; }
      for (const turn of state.phase2b.turns.filter(t => !terminal.has(t.status)
        || (t.status === 'interrupted' && t.error === 'STORAGE_OR_PROCESS_ERROR'))) {
        if (!turn.messageId && turn.kind !== 'perspective_choice') {
          const message = await this.memory.appendMessage({ sessionId: id, ownerId: OWNER,
            key: `user:${turn.id}`, role: 'user', text: turn.text });
          turn.messageId = message.id;
          await this.patchTurn(id, turn.id, { messageId: message.id });
        }
        // Replay only already-persisted responses. Never a model call on boot or GET/reload.
        const attempt = turn.messageId && state.classifications[turn.messageId];
        if (attempt?.status === 'response_saved') await this.memory.commitSavedResponse({ sessionId: id, ownerId: OWNER, messageId: turn.messageId });
        const call = (await this.ledger.all()).find(c => c.turnId === turn.id && c.role === 'facilitator'
          && c.operation === undefined && c.status === 'completed'
          && c.promptVersion === (state.phase2b.facilitatorContract === 'v3' ? FACILITATOR_VERSION_V3 : FACILITATOR_VERSION));
        if (call?.raw?.trim()) {
          await this.commitFacilitator(id, turn.id, turn.messageId, call.raw);
        } else {
          await this.store.transact(id, current => {
            const t = current.phase2b.turns.find(t => t.id === turn.id);
            t.status = current.phase2b.facilitatorContract === 'v3' ? 'partial' : 'interrupted';
            t.error = 'PROCESS_INTERRUPTED'; t.finishedAt = now();
            if (t.kind === 'perspective_choice') {
              t.classifierStatus = 'skipped_control'; t.facilitatorStatus = 'interrupted';
              return { state: current, value: null };
            }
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
      current.phase2b ??= { version: VERSION_2B, config: this.config, turns: [], problems: emptyProblems(),
        ...(this.config.facilitatorContract === 'v3' ? { facilitatorContract: 'v3', perspectives: emptyPerspectives() } : {}),
        ...(this.discoveryRuntime ? { facilitatorContract: DISCOVERY_FACILITATOR_CONTRACT,
          discovery: emptyDiscovery(), discoveryAdmissions: {} } : {}) };
      this.checkSessionContract(current);
      return { state: current, value: null };
    });
    return this.view(state.id);
  }
  async state(id) {
    const state = await this.memory.getSession({ sessionId: id, ownerId: OWNER });
    if (state.phase2b?.version !== VERSION_2B) throw fail('FOREIGN_SESSION');
    this.checkSessionContract(state);
    return state;
  }
  checkSessionContract(state) {
    // Missing legacy version means the original v2 only; it never activates Discovery.
    if ((state.phase2b.facilitatorContract ?? 'v2') !== (this.config.facilitatorContract ?? 'v2')) throw fail('SESSION_CONTRACT_MISMATCH');
    if (this.discoveryRuntime && state.phase2b.discovery?.version !== 'perspective-discovery-1') throw fail('DISCOVERY_VERSION_MISMATCH');
  }
  async patchTurn(sessionId, turnId, patch) {
    return this.store.transact(sessionId, state => {
      Object.assign(state.phase2b.turns.find(t => t.id === turnId), patch);
      return { state, value: null };
    });
  }
  async submit(sessionId, { key, text }) {
    if (!isKey(key) || typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > this.config.limits.messageBytes) throw fail('INVALID_MESSAGE');
    await this.state(sessionId);
    const claim = await this.store.transact(sessionId, state => {
      const previous = state.phase2b.turns.find(t => t.key === key);
      if (previous) {
        if (previous.kind === 'perspective_choice' || previous.text !== text) throw fail('IDEMPOTENCY_CONFLICT');
        return { state, value: { previous: true, turn: previous }, write: false };
      }
      if (state.phase2b.turns.some(t => !terminal.has(t.status))) throw fail('TURN_IN_PROGRESS');
      if (this.discoveryRuntime && unfinishedDiscovery(state)) throw fail('TURN_IN_PROGRESS');
      if (this.discoveryRuntime && state.phase2b.discovery.stop) throw fail('DISCOVERY_STOPPED');
      if (this.config.maxTurns && interactionCounts(state).userTurns >= this.config.maxTurns) throw fail('TURN_LIMIT');
      const turn = { id: randomUUID(), key, text, status: 'saving', createdAt: now(),
        classifierStatus: 'not_started', facilitatorStatus: 'not_started', error: null };
      state.phase2b.turns.push(turn);
      return { state, value: { turn } };
    });
    if (!claim.previous) {
      const turn = claim.turn;
      // The synchronous prefix ensures the user message is durable before POST is acknowledged.
      try {
        const message = await this.memory.appendMessage({ sessionId, ownerId: OWNER, key: `user:${turn.id}`, role: 'user', text });
        await this.patchTurn(sessionId, turn.id, { messageId: message.id, status: 'classifying', classifierStatus: 'processing' });
        const job = this.process(sessionId, turn, message).catch(async () => {
          await this.patchTurn(sessionId, turn.id, { status: this.config.facilitatorContract === 'v3' || this.discoveryRuntime ? 'partial' : 'interrupted',
            error: 'STORAGE_OR_PROCESS_ERROR', finishedAt: now() });
        }).finally(() => this.jobs.delete(turn.id));
        this.jobs.set(turn.id, job);
      } catch (e) {
        await this.patchTurn(sessionId, turn.id, { status: this.config.facilitatorContract === 'v3' ? 'partial' : 'failed',
          error: 'MESSAGE_SAVE_FAILED', finishedAt: now() });
        throw fail('MESSAGE_SAVE_FAILED');
      }
    }
    else if (this.discoveryRuntime) await this.discoveryRuntime.resumeReceipt(sessionId, claim.turn.id);
    return this.view(sessionId);
  }
  async controlDiscovery(sessionId, input) {
    if (!this.discoveryRuntime) throw fail('DISCOVERY_NOT_ENABLED');
    return this.discoveryRuntime.control(sessionId, input);
  }
  async choosePerspective(sessionId, { key, offerId, choice }) {
    if (!isKey(key) || typeof offerId !== 'string' || !['continue', 'explore'].includes(choice)) throw fail('INVALID_PERSPECTIVE_CHOICE');
    await this.state(sessionId);
    const claim = await this.store.transact(sessionId, state => {
      if (state.phase2b.facilitatorContract !== 'v3') throw fail('PERSPECTIVES_NOT_ENABLED');
      const previous = state.phase2b.turns.find(t => t.key === key);
      if (previous) {
        if (previous.kind !== 'perspective_choice' || previous.offerId !== offerId || previous.choice !== choice) throw fail('IDEMPOTENCY_CONFLICT');
        return { state, value: { previous: true }, write: false };
      }
      if (state.phase2b.turns.some(t => !terminal.has(t.status))) throw fail('TURN_IN_PROGRESS');
      // Controls consume LLM call slots and budget, never the user-message allowance.
      const message = state.messages.filter(m => m.role === 'user').at(-1);
      if (!message) throw fail('INVALID_PERSPECTIVE_CHOICE');
      const turn = { id: randomUUID(), key, kind: 'perspective_choice', offerId, choice,
        messageId: message.id, status: 'facilitating', classifierStatus: 'skipped_control',
        facilitatorStatus: 'not_started', error: null, createdAt: now() };
      turn.decision = applyPerspectiveChoice(state, turn);
      state.phase2b.turns.push(turn);
      return { state, value: { turn, message } };
    });
    if (!claim.previous) {
      const { turn, message } = claim;
      const job = this.process(sessionId, turn, message).catch(async () => {
        await this.patchTurn(sessionId, turn.id, { status: this.config.facilitatorContract === 'v3' ? 'partial' : 'interrupted',
          error: 'STORAGE_OR_PROCESS_ERROR', finishedAt: now() });
      }).finally(() => this.jobs.delete(turn.id));
      this.jobs.set(turn.id, job);
    }
    return this.view(sessionId);
  }
  async process(sessionId, turn, message) {
    if (this.discoveryRuntime) return this.discoveryRuntime.process(sessionId, { ...turn, messageId: message.id });
    const generate = (role, request, signal) => paidCall({ ledger: this.ledger, adapter: this.adapter, config: this.config,
      sessionId, turnId: turn.id, role, request, signal });
    let attempt = { status: 'skipped_control', diagnostics: null };
    if (turn.kind !== 'perspective_choice') {
      const service = new LightMemoryService({ store: this.store,
        provider: { generate: (request, { signal }) => generate('classifier', request, signal) },
        limits: { timeoutMs: this.config.limits.timeoutMs + 5000, maxContextBytes: this.config.limits.maxRequestBytes,
          maxResponseBytes: this.config.limits.maxResponseBytes } });
      attempt = await service.analyzeMessage({ sessionId, ownerId: OWNER, messageId: message.id });
      await this.patchTurn(sessionId, turn.id, { classifierStatus: attempt.status });
      if (!['completed', 'partial'].includes(attempt.status)) {
        const call = (await this.ledger.all()).find(c => c.turnId === turn.id && c.role === 'classifier');
        await this.patchTurn(sessionId, turn.id, { status: this.config.facilitatorContract === 'v3' ? 'partial' : 'failed', facilitatorStatus: 'skipped',
          error: call?.error || attempt.diagnostics?.errors?.[0]?.code || 'CLASSIFIER_FAILED', finishedAt: now() });
        return;
      }
    }
    await this.patchTurn(sessionId, turn.id, { status: 'facilitating', facilitatorStatus: 'processing' });
    const request = buildFacilitatorRequest(await this.state(sessionId), message, attempt, turn.kind === 'perspective_choice' ? turn.decision : null);
    let result;
    try { result = await generate('facilitator', request); }
    catch (error) {
      await this.patchTurn(sessionId, turn.id, { status: this.config.facilitatorContract === 'v3' ? 'partial' : 'failed',
        facilitatorStatus: 'failed', error: safeCode(error), finishedAt: now() });
      return;
    }
    await this.commitFacilitator(sessionId, turn.id, message.id, result.content);
  }
  async commitFacilitator(sessionId, turnId, messageId, raw) {
    if (this.discoveryRuntime) return this.discoveryRuntime.commit(sessionId, turnId, raw);
    // Persist admission first, then use the real memory service for idempotent assistant append.
    // Restart replays the saved raw response, never the provider, and reuses the admission receipt.
    const admission = await this.store.transact(sessionId, state => {
      const result = admitProblems(state, turnId, messageId, raw);
      if (state.phase2b.facilitatorContract === 'v3') {
        let value; try { value = JSON.parse(raw)?.perspective; } catch { /* Invalid raw remains in both receipts. */ }
        admitPerspective(state, state.phase2b.turns.find(t => t.id === turnId), value, raw);
      }
      return { value: result, state };
    });
    // Older receipts and v2 retain their original reply; v3 stores its canonical text once.
    const assistantText = admission.assistantText ?? admission.reply;
    const assistant = assistantText && await this.memory.appendMessage({ sessionId, ownerId: OWNER,
      key: `assistant:${turnId}`, role: 'assistant', text: assistantText });
    const state = await this.state(sessionId), turn = state.phase2b.turns.find(t => t.id === turnId);
    const classifierStatus = turn.kind === 'perspective_choice' ? 'skipped_control' : state.classifications[messageId]?.status;
    const perspectiveErrors = state.phase2b.perspectives?.admissions[turnId]?.errors ?? [];
    const partial = admission.errors.length > 0 || admission.rejected.length > 0 || perspectiveErrors.length > 0;
    await this.patchTurn(sessionId, turnId, {
      ...(state.phase2b.facilitatorContract === 'v3' && assistant ? { assistantMessageId: assistant.id } : {}),
      status: !admission.reply ? (state.phase2b.facilitatorContract === 'v3' ? 'partial' : 'failed')
          : partial || classifierStatus === 'partial' ? 'partial' : 'completed',
      classifierStatus, facilitatorStatus: !admission.reply ? 'failed' : partial ? 'partial' : 'completed',
      error: !admission.reply ? admission.errors[0]?.code || 'FACILITATOR_INVALID_REPLY'
        : partial ? (perspectiveErrors.length ? 'PERSPECTIVE_ADMISSION_PARTIAL' : 'PROBLEM_ADMISSION_PARTIAL') : null, finishedAt: now(),
    });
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
    return { version: VERSION_2B, session: state, counters: interactionCounts(state, calls), activeMatrix: matrix(state),
      ...(this.discoveryRuntime ? { discovery: discoveryView(state.phase2b.discovery) } : {}),
      ...(state.phase2b.facilitatorContract === 'v3' || this.discoveryRuntime ? {} : { problemReadiness: legacyV2Readiness(state.phase2b.problems) }),
      pending: state.records.filter(r => r.status === 'needs_clarification'), admissionRecovery,
      calls, totals: totals(calls), roleTotals: Object.fromEntries(['classifier', 'facilitator'].map(r => [r, totals(calls.filter(c => c.role === r))])),
      busy: state.phase2b.turns.some(t => !terminal.has(t.status)),
      note: 'Aktualność techniczna nie potwierdza kompletności ani poprawności semantycznej pamięci.' };
  }
  async diagnostics(id) {
    const view = await this.view(id);
    return { problemMemory: view.session.phase2b.problems, diagnosticVersion: 'phase2b-diagnostics-1', exportedAt: now(), ...view,
      classificationOperations: Object.values(view.session.classifications).map(a => ({ messageId: a.messageId,
        status: a.status, raw: a.raw, applied: view.session.changes.filter(c => c.sourceMessageId === a.messageId),
        rejected: a.diagnostics?.rejected ?? [], admission: a.diagnostics })) };
  }
}
function isKey(value) { return typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value); }
