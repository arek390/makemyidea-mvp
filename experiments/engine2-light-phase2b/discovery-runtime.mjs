import { randomUUID } from 'node:crypto';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { VERSION } from '../../src/engine2-light/contract.mjs';
import { applyDiscoveryOperation } from './discovery.mjs';
import { DISCOVERY_FACILITATOR_CONTRACT as contract, DISCOVERY_FACILITATOR_PROMPT_VERSION,
  buildDiscoveryFacilitatorRequest, validateDiscoveryFacilitatorResponse } from './discovery-facilitator.mjs';
import { composeAssistantText } from './problems.mjs';
import { paidCall, safeCode } from './transport.mjs';
import { fail } from './config.mjs';

const OWNER = 'phase2b-local';
const terminal = new Set(['completed', 'partial', 'failed', 'interrupted']);
const now = () => new Date().toISOString();
const isKey = key => typeof key === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(key);
const currentCycle = state => state.phase2b.discovery.cycles.find(c => c.id === state.phase2b.discovery.currentCycleId);
const eventFor = turn => turn.kind === 'discovery_control'
  ? { kind: turn.action, perspectiveId: turn.perspectiveId } : { kind: 'user_message', messageId: turn.messageId };
function operate(state, turn, suffix, type, data = {}) {
  const result = applyDiscoveryOperation(state.phase2b.discovery,
    { key: `runtime:${turn.id}:${suffix}`, type, ...data }, { messages: state.messages });
  state.phase2b.discovery = result.memory;
  return result.result;
}
function finishTurn(state, turn, receipt) {
  const classifierStatus = turn.kind === 'discovery_control' ? 'skipped_control' : state.classifications[turn.messageId]?.status;
  Object.assign(turn, { assistantMessageId: receipt.assistantMessageId, classifierStatus,
    status: receipt.errors.length || classifierStatus === 'partial' ? 'partial' : 'completed',
    facilitatorStatus: receipt.errors.length ? 'failed' : 'completed', error: receipt.errors[0]?.code ?? null, finishedAt: receipt.finishedAt });
}
export function unfinishedDiscovery(state) {
  return Object.values(state.phase2b.discoveryAdmissions ?? {}).some(r => !r.finalized)
    || state.phase2b.turns.some(t => t.error === 'STORAGE_OR_PROCESS_ERROR');
}

// Opt-in orchestration only. Session/call/USD limits stay in ChatEngine/CallLedger,
// not in the Discovery memory. No session/cycle quota or production credit logic here.
export class DiscoveryRuntime {
  constructor(engine) { this.engine = engine; }
  service(provider) {
    const e = this.engine;
    return new LightMemoryService({ store: e.store, captureAdmittedAdds: true, provider,
      limits: { timeoutMs: e.config.limits.timeoutMs + 5000, maxContextBytes: e.config.limits.maxRequestBytes,
        maxResponseBytes: e.config.limits.maxResponseBytes } });
  }
  async prepareUser(sessionId, turnId) {
    return this.engine.store.transact(sessionId, state => {
      const turn = state.phase2b.turns.find(t => t.id === turnId);
      if (!Object.hasOwn(turn, 'discoveryCycleId')) {
        const cycle = currentCycle(state);
        turn.discoveryCycleId = cycle?.status === 'open' ? cycle.id : null;
        if (turn.discoveryCycleId) operate(state, turn, 'user', 'record_user_message',
          { cycleId: turn.discoveryCycleId, messageId: turn.messageId });
      }
      return { state, value: turn };
    });
  }
  async syncAdmission(sessionId, turnId) {
    return this.engine.store.transact(sessionId, state => {
      const turn = state.phase2b.turns.find(t => t.id === turnId), attempt = state.classifications[turn.messageId];
      if (turn.discoveryAdmissionSaved || !['completed', 'partial'].includes(attempt?.status)) return { state, value: null, write: false };
      if (!Array.isArray(attempt.admittedAdds)) throw fail('DISCOVERY_ADMISSION_SIGNAL_MISSING');
      if (turn.discoveryCycleId) for (const [i, add] of attempt.admittedAdds.entries()) {
        if (add.sourceMessageId !== turn.messageId) throw fail('DISCOVERY_INVALID_ADMISSION_SOURCE');
        operate(state, turn, `admission:${i}`, 'record_admission', { cycleId: turn.discoveryCycleId,
          sourceMessageId: turn.messageId, kind: 'add', category: add.category, accepted: true });
      }
      turn.discoveryAdmissionSaved = true;
      return { state, value: null };
    });
  }
  async control(sessionId, { key, action, perspectiveId = null }) {
    if (!isKey(key) || !['select_perspective', 'continue_cycle', 'choose_perspective'].includes(action)
      || (action === 'choose_perspective' ? perspectiveId !== null : typeof perspectiveId !== 'string')) throw fail('DISCOVERY_INVALID_CONTROL');
    const e = this.engine;
    await e.state(sessionId);
    const claim = await e.store.transact(sessionId, state => {
      const previous = state.phase2b.turns.find(t => t.key === key);
      if (previous) {
        if (previous.kind !== 'discovery_control' || previous.action !== action || previous.perspectiveId !== perspectiveId) throw fail('IDEMPOTENCY_CONFLICT');
        return { state, value: { previous: true, turn: previous }, write: false };
      }
      if (state.phase2b.turns.some(t => !terminal.has(t.status)) || unfinishedDiscovery(state)) throw fail('TURN_IN_PROGRESS');
      if (state.phase2b.discovery.stop) throw fail('DISCOVERY_STOPPED');
      const cycle = currentCycle(state);
      if (action === 'continue_cycle' && (state.phase2b.discovery.activeId !== perspectiveId
        || !['open', 'completed'].includes(cycle?.status))) throw fail('DISCOVERY_INVALID_CONTROL');
      const turn = { id: randomUUID(), key, kind: 'discovery_control', action, perspectiveId, status: 'facilitating',
        classifierStatus: 'skipped_control', facilitatorStatus: 'not_started', error: null, createdAt: now() };
      let callMini = false;
      if (action === 'choose_perspective') operate(state, turn, 'selection', 'await_selection');
      else {
        const started = operate(state, turn, 'start', 'start_cycle', { perspectiveId });
        turn.discoveryCycleId = started.cycleId;
        callMini = started.started;
      }
      if (!callMini) Object.assign(turn, { status: 'completed', facilitatorStatus: 'skipped_control', finishedAt: now() });
      state.phase2b.turns.push(turn);
      return { state, value: { turn, callMini } };
    });
    if (claim.previous) await this.resumeReceipt(sessionId, claim.turn.id);
    else if (claim.callMini) {
      const job = this.process(sessionId, claim.turn).catch(() => e.patchTurn(sessionId, claim.turn.id,
        { status: 'partial', error: 'STORAGE_OR_PROCESS_ERROR', finishedAt: now() })).finally(() => e.jobs.delete(claim.turn.id));
      e.jobs.set(claim.turn.id, job);
    }
    return e.view(sessionId);
  }
  async process(sessionId, turn) {
    const e = this.engine;
    const generate = (role, request, signal) => paidCall({ ledger: e.ledger, adapter: e.adapter, config: e.config,
      sessionId, turnId: turn.id, role, request, signal });
    let attempt = { status: 'skipped_control', diagnostics: null };
    if (turn.kind !== 'discovery_control') {
      turn = await this.prepareUser(sessionId, turn.id);
      attempt = await this.service({ generate: (request, { signal }) => generate('classifier', request, signal) })
        .analyzeMessage({ sessionId, ownerId: OWNER, messageId: turn.messageId });
      await e.patchTurn(sessionId, turn.id, { classifierStatus: attempt.status });
      if (!['completed', 'partial'].includes(attempt.status)) {
        const call = (await e.ledger.all()).find(c => c.turnId === turn.id && c.role === 'classifier');
        await this.failure(sessionId, turn.id, call?.error || attempt.diagnostics?.errors?.[0]?.code || 'CLASSIFIER_FAILED', 'skipped');
        return;
      }
      // These committed signals close a finding cycle BEFORE Mini sees its context.
      await this.syncAdmission(sessionId, turn.id);
    }
    await e.patchTurn(sessionId, turn.id, { status: 'facilitating', facilitatorStatus: 'processing' });
    let result;
    try {
      const request = buildDiscoveryFacilitatorRequest({ contract, state: await e.state(sessionId), event: eventFor(turn),
        classification: attempt, maxRequestBytes: e.config.limits.maxRequestBytes });
      result = await generate('facilitator', request);
    } catch (error) {
      await this.failure(sessionId, turn.id, error?.code === 'DISCOVERY_REQUEST_LIMIT' ? 'REQUEST_LIMIT' : safeCode(error));
      return;
    }
    await this.commit(sessionId, turn.id, result.content);
  }
  async failure(sessionId, turnId, code, facilitatorStatus = 'failed') {
    const e = this.engine;
    if (code === 'BUDGET_LIMIT') {
      const calls = (await e.ledger.all()).filter(c => c.status !== 'blocked');
      const reason = calls.length >= e.config.limits.totalCalls
        || calls.filter(c => c.sessionId === sessionId).length >= e.config.limits.sessionCalls ? 'LLM_CALL_LIMIT' : 'BUDGET_LIMIT';
      await e.store.transact(sessionId, state => {
        const turn = state.phase2b.turns.find(t => t.id === turnId);
        operate(state, turn, 'financial-stop', 'stop', { reason: state.phase2b.discovery.stop?.reason ?? reason });
        return { state, value: null };
      });
    }
    await e.patchTurn(sessionId, turnId, { status: 'partial', facilitatorStatus, error: code, finishedAt: now() });
  }
  async commit(sessionId, turnId, raw) {
    const e = this.engine;
    const receipt = await e.store.transact(sessionId, state => {
      state.phase2b.discoveryAdmissions ??= {};
      const previous = state.phase2b.discoveryAdmissions[turnId];
      if (previous) {
        if (previous.raw !== raw) throw fail('DISCOVERY_RECEIPT_CONFLICT');
        return { state, value: previous, write: false };
      }
      const turn = state.phase2b.turns.find(t => t.id === turnId);
      let value, errors;
      try { value = JSON.parse(raw); } catch { errors = [{ code: 'INVALID_JSON', path: '' }]; }
      if (!errors) errors = validateDiscoveryFacilitatorResponse({ contract, state, event: eventFor(turn), value });
      const receipt = { turnId, raw, value: value ?? null, errors, assistantText: null,
        cycleId: null, finalized: false, createdAt: now() };
      if (!errors.length) {
        // All contract operations are one atomic transaction, prior to the assistant append.
        const proposed = new Map();
        for (const [i, change] of value.perspectiveChanges.entries()) {
          const { op, rationale, ...data } = change;
          const result = operate(state, turn, `perspective:${i}`, op === 'add' ? 'add_perspective' : 'update_perspective', data);
          if (op === 'add') proposed.set(i, result.perspectiveId);
        }
        if (value.answeredQuestionId !== null) operate(state, turn, 'answer', 'record_answer',
          { cycleId: turn.discoveryCycleId, questionId: value.answeredQuestionId, messageId: turn.messageId });
        const direction = value.userDirection;
        if (direction?.action === 'choose_perspective') operate(state, turn, 'selection', 'await_selection');
        else if (direction) operate(state, turn, 'direction', 'start_cycle', {
          perspectiveId: direction.perspectiveId ?? proposed.get(direction.newPerspectiveIndex) });
        if (value.question?.scope === 'exploration') {
          const cycle = currentCycle(state);
          if (cycle?.status !== 'open') throw fail('DISCOVERY_CYCLE_NOT_OPEN');
          receipt.cycleId = cycle.id;
        }
        receipt.assistantText = composeAssistantText(value.reply, value.question);
      }
      state.phase2b.discoveryAdmissions[turnId] = receipt;
      return { state, value: receipt };
    });
    if (receipt.finalized) {
      // A write may have committed before the storage layer reported an error to its caller.
      await e.store.transact(sessionId, state => {
        const turn = state.phase2b.turns.find(t => t.id === turnId);
        if (turn.error !== 'STORAGE_OR_PROCESS_ERROR') return { state, value: null, write: false };
        finishTurn(state, turn, receipt);
        return { state, value: null };
      });
      return;
    }
    const assistant = receipt.assistantText && await e.memory.appendMessage({ sessionId, ownerId: OWNER,
      key: `assistant:${turnId}`, role: 'assistant', text: receipt.assistantText });
    await e.store.transact(sessionId, state => {
      const saved = state.phase2b.discoveryAdmissions[turnId], turn = state.phase2b.turns.find(t => t.id === turnId);
      if (saved.finalized) return { state, value: null, write: false };
      // Count only after the exact canonical message is durable. Repeated recovery reuses this key.
      if (saved.cycleId) {
        const rephraseOf = saved.value.question.rephraseOf;
        const result = operate(state, turn, 'question', rephraseOf ? 'revise_question' : 'record_question', { cycleId: saved.cycleId,
          ...(rephraseOf ? { questionId: rephraseOf } : {}),
          assistantMessageId: assistant.id, text: saved.value.question.text });
        saved.questionId = result.questionId;
      }
      saved.assistantMessageId = assistant?.id ?? null; saved.finalized = true; saved.finishedAt = now();
      finishTurn(state, turn, saved);
      return { state, value: null };
    });
  }
  async resumeReceipt(sessionId, turnId) {
    const state = await this.engine.state(sessionId);
    const receipt = state.phase2b.discoveryAdmissions?.[turnId];
    if (receipt && !receipt.finalized) await this.commit(sessionId, turnId, receipt.raw);
    else if (state.phase2b.turns.find(t => t.id === turnId)?.error === 'STORAGE_OR_PROCESS_ERROR') await this.recoverTurn(sessionId, turnId);
  }
  async recoverTurn(sessionId, turnId) {
    const e = this.engine;
    let state = await e.state(sessionId), turn = state.phase2b.turns.find(t => t.id === turnId);
    if (turn.kind !== 'discovery_control') {
      if (!turn.messageId) {
        const message = await e.memory.appendMessage({ sessionId, ownerId: OWNER, key: `user:${turn.id}`, role: 'user', text: turn.text });
        await e.patchTurn(sessionId, turn.id, { messageId: message.id });
      }
      turn = await this.prepareUser(sessionId, turn.id);
      state = await e.state(sessionId);
      let attempt = state.classifications[turn.messageId];
      const classifierCall = (await e.ledger.all()).find(c => c.turnId === turn.id && c.role === 'classifier'
        && c.status === 'completed' && c.promptVersion === VERSION);
      if (attempt?.status === 'processing' && classifierCall?.raw) {
        await e.store.transact(sessionId, s => {
          Object.assign(s.classifications[turn.messageId], { status: 'response_saved', raw: classifierCall.raw,
            usage: classifierCall.usage, model: classifierCall.actualModel });
          return { state: s, value: null };
        });
        attempt = { status: 'response_saved' };
      }
      if (attempt?.status === 'response_saved') await this.service().commitSavedResponse({ sessionId, ownerId: OWNER, messageId: turn.messageId });
      await this.syncAdmission(sessionId, turn.id);
    }
    state = await e.state(sessionId);
    const receipt = state.phase2b.discoveryAdmissions?.[turnId];
    const call = (await e.ledger.all()).find(c => c.turnId === turn.id && c.role === 'facilitator'
      && c.operation === undefined && c.status === 'completed' && c.promptVersion === DISCOVERY_FACILITATOR_PROMPT_VERSION);
    if (receipt || call?.raw?.trim()) return this.commit(sessionId, turn.id, receipt?.raw ?? call.raw);
    const blocked = (await e.ledger.all()).find(c => c.turnId === turn.id && c.status === 'blocked' && c.error === 'BUDGET_LIMIT');
    if (blocked) return this.failure(sessionId, turn.id, 'BUDGET_LIMIT', blocked.role === 'classifier' ? 'skipped' : 'failed');
    await e.store.transact(sessionId, s => {
      const t = s.phase2b.turns.find(t => t.id === turnId);
      if (t.kind !== 'discovery_control') {
        let a = s.classifications[t.messageId];
        if (!a) a = s.classifications[t.messageId] = { id: randomUUID(), messageId: t.messageId, version: VERSION, raw: null, status: 'failed' };
        if (a.status === 'processing' || a.status === 'failed') Object.assign(a, { status: 'failed', finishedAt: now(),
          diagnostics: a.diagnostics ?? { errors: [{ code: 'PROCESS_INTERRUPTED', path: '' }], completenessVerified: false } });
        t.classifierStatus = a.status;
      }
      Object.assign(t, { status: 'partial', error: 'PROCESS_INTERRUPTED', facilitatorStatus: 'interrupted', finishedAt: now() });
      return { state: s, value: null };
    });
  }
  async recover(sessionId) {
    const state = await this.engine.state(sessionId);
    for (const turn of state.phase2b.turns) if (!terminal.has(turn.status) || turn.error === 'STORAGE_OR_PROCESS_ERROR'
      || (state.phase2b.discoveryAdmissions?.[turn.id] && !state.phase2b.discoveryAdmissions[turn.id].finalized)) {
      await this.recoverTurn(sessionId, turn.id);
    }
  }
}
