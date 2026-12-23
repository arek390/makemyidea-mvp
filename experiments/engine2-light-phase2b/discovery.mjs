import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const DISCOVERY_VERSION = 'perspective-discovery-1';
export const MAX_CYCLE_QUESTIONS = 3;
export const DISCOVERY_STATUSES = ['available', 'active', 'explored_with_finding', 'explored_without_finding'];

// Internal state operations, not a Mini response contract. No provider, prompt, budget or UI dependency.
const fields = {
  add_perspective: ['name', 'purpose', 'sourceMessageIds'],
  update_perspective: ['perspectiveId', 'name', 'purpose', 'sourceMessageIds'],
  start_cycle: ['perspectiveId'],
  record_user_message: ['cycleId', 'messageId'],
  record_question: ['cycleId', 'assistantMessageId', 'text'],
  revise_question: ['cycleId', 'questionId', 'assistantMessageId', 'text'],
  record_answer: ['cycleId', 'questionId', 'messageId'],
  record_admission: ['cycleId', 'sourceMessageId', 'kind', 'category', 'accepted'],
  interrupt_cycle: ['cycleId', 'reason'],
  await_selection: [],
  stop: ['reason'],
};
const categories = ['asIs', 'notWorking', 'shouldBe'];
const kinds = ['add', 'correct', 'duplicate', 'uncertain', 'resolve', 'withdraw', 'unclassified'];
const stopReasons = ['BUDGET_LIMIT', 'LLM_CALL_LIMIT', 'TURN_LIMIT', 'USER_ENDED'];
const nonempty = value => typeof value === 'string' && Boolean(value.trim());
const fail = code => { throw Object.assign(new Error(code), { code }); };
const requireText = value => { if (!nonempty(value)) fail('DISCOVERY_EMPTY_FIELD'); };
function checkMemory(memory) {
  if (memory?.version !== DISCOVERY_VERSION) fail('DISCOVERY_VERSION_MISMATCH');
}

export function emptyDiscovery() {
  return { version: DISCOVERY_VERSION, phase: 'awaiting_selection', activeId: null, currentCycleId: null,
    items: [], cycles: [], questions: [], history: [], stop: null };
}

/**
 * Pure reducer. messages must be the committed session messages. The storage wrapper below
 * supplies them inside the session transaction. A failed operation never mutates its input.
 * record_admission accepts a trusted technical signal from future orchestration, not raw LLM
 * output or diagnostics.newRecords. accepted=true/add means an actually new admitted add,
 * not a proposed add that was deduplicated. Stage 1 deliberately does not derive that signal.
 * Apply admission signals before recording an answer to question 3 so a finding retains priority.
 */
export function applyDiscoveryOperation(memory, operation, { messages = [], id = randomUUID, at = new Date().toISOString() } = {}) {
  checkMemory(memory);
  if (!operation || typeof operation !== 'object' || Array.isArray(operation)
    || typeof operation.type !== 'string' || !Object.hasOwn(fields, operation.type)
    || !nonempty(operation.key)) fail('DISCOVERY_INVALID_OPERATION');
  const allowed = ['key', 'type', ...fields[operation.type]];
  if (Object.keys(operation).some(k => !allowed.includes(k)) || allowed.some(k => !Object.hasOwn(operation, k))) {
    fail('DISCOVERY_INVALID_OPERATION');
  }
  const previous = memory.history.find(h => h.key === operation.key);
  if (previous) {
    if (!isDeepStrictEqual(previous.operation, operation)) fail('DISCOVERY_IDEMPOTENCY_CONFLICT');
    return { memory: structuredClone(memory), result: structuredClone(previous.result) };
  }
  if (memory.phase === 'stopped' && operation.type !== 'stop') fail('DISCOVERY_STOPPED');
  requireText(at);
  const next = structuredClone(memory);
  const perspective = targetId => {
    const item = next.items.find(p => p.id === targetId);
    if (!item) fail('DISCOVERY_UNKNOWN_PERSPECTIVE');
    return item;
  };
  const cycle = cycleId => {
    const item = next.cycles.find(c => c.id === cycleId);
    if (!item) fail('DISCOVERY_UNKNOWN_CYCLE');
    return item;
  };
  const openCycle = cycleId => {
    const item = cycle(cycleId);
    if (item.status !== 'open' || next.currentCycleId !== cycleId) fail('DISCOVERY_CYCLE_NOT_OPEN');
    return item;
  };
  const message = (messageId, role) => {
    const item = messages.find(m => m.id === messageId);
    if (!item || item.role !== role || !Number.isSafeInteger(item.seq) || item.seq < 1) fail('DISCOVERY_INVALID_MESSAGE');
    return item;
  };
  const sources = refs => {
    if (!Array.isArray(refs) || !refs.length || new Set(refs).size !== refs.length) fail('DISCOVERY_INVALID_SOURCES');
    for (const ref of refs) message(ref, 'user');
  };
  const newId = () => {
    const value = id(); requireText(value);
    if ([...next.items, ...next.cycles, ...next.questions].some(item => item.id === value)) fail('DISCOVERY_ID_COLLISION');
    return value;
  };
  const bindUser = (item, messageId) => {
    const source = message(messageId, 'user');
    if (source.seq <= item.startedAfterSeq
      || next.cycles.some(c => c.id !== item.id && c.userMessageIds.includes(messageId))) fail('DISCOVERY_MESSAGE_OUTSIDE_CYCLE');
    if (!item.userMessageIds.includes(messageId)) item.userMessageIds.push(messageId);
    return source;
  };
  const endCycle = (item, status, reason) => {
    item.status = status; item.endReason = reason; item.endedAt = at;
  };
  const complete = (item, reason) => {
    endCycle(item, 'completed', reason);
    next.phase = 'awaiting_cycle_decision';
  };
  let result;
  switch (operation.type) {
    case 'add_perspective': {
      requireText(operation.name); requireText(operation.purpose); sources(operation.sourceMessageIds);
      const item = { id: newId(), name: operation.name, purpose: operation.purpose,
        sourceMessageIds: [...operation.sourceMessageIds], order: next.items.length + 1, createdAt: at, updatedAt: at };
      next.items.push(item);
      result = { perspectiveId: item.id };
      break;
    }
    case 'update_perspective': {
      const item = perspective(operation.perspectiveId);
      requireText(operation.name); requireText(operation.purpose); sources(operation.sourceMessageIds);
      item.name = operation.name; item.purpose = operation.purpose; item.updatedAt = at;
      item.sourceMessageIds = [...new Set([...item.sourceMessageIds, ...operation.sourceMessageIds])];
      result = { perspectiveId: item.id };
      break;
    }
    case 'start_cycle': {
      const item = perspective(operation.perspectiveId);
      const current = next.cycles.find(c => c.id === next.currentCycleId);
      if (current?.status === 'open' && current.perspectiveId === item.id) {
        result = { cycleId: current.id, started: false }; break;
      }
      if (current?.status === 'open') endCycle(current, 'interrupted', 'perspective_changed');
      const seqs = messages.map(m => m.seq);
      if (seqs.some(seq => !Number.isSafeInteger(seq) || seq < 1)) fail('DISCOVERY_INVALID_MESSAGE');
      const created = { id: newId(), perspectiveId: item.id,
        number: next.cycles.filter(c => c.perspectiveId === item.id).length + 1,
        status: 'open', endReason: null, startedAfterSeq: Math.max(0, ...seqs),
        questionIds: [], userMessageIds: [], finding: null, createdAt: at, endedAt: null };
      next.cycles.push(created); next.activeId = item.id; next.currentCycleId = created.id; next.phase = 'exploring';
      result = { cycleId: created.id, started: true };
      break;
    }
    case 'record_user_message': {
      const item = openCycle(operation.cycleId);
      bindUser(item, operation.messageId);
      result = { cycleId: item.id, messageId: operation.messageId };
      break;
    }
    case 'record_question': {
      const item = cycle(operation.cycleId), source = message(operation.assistantMessageId, 'assistant');
      requireText(operation.text);
      if (typeof source.text !== 'string' || !source.text.includes(operation.text)
        || source.seq <= item.startedAfterSeq) fail('DISCOVERY_QUESTION_NOT_SAVED');
      const saved = next.questions.find(q => q.assistantMessageId === source.id
        || q.versions?.some(v => v.assistantMessageId === source.id));
      if (saved) {
        if (saved.cycleId !== item.id || saved.assistantMessageId !== source.id || saved.text !== operation.text) fail('DISCOVERY_QUESTION_MESSAGE_CONFLICT');
        result = { questionId: saved.id, recorded: false }; break;
      }
      openCycle(item.id);
      if (item.questionIds.length >= MAX_CYCLE_QUESTIONS) fail('DISCOVERY_QUESTION_LIMIT');
      const question = { id: newId(), cycleId: item.id, assistantMessageId: source.id, text: operation.text,
        number: item.questionIds.length + 1, answerState: 'pending', answerMessageIds: [], createdAt: at,
        versions: [{ assistantMessageId: source.id, text: operation.text, createdAt: at }] };
      next.questions.push(question); item.questionIds.push(question.id);
      result = { questionId: question.id, recorded: true };
      break;
    }
    case 'revise_question': {
      const item = cycle(operation.cycleId), question = next.questions.find(q => q.id === operation.questionId);
      if (!question || question.cycleId !== item.id) fail('DISCOVERY_UNKNOWN_QUESTION');
      const source = message(operation.assistantMessageId, 'assistant'); requireText(operation.text);
      if (typeof source.text !== 'string' || !source.text.includes(operation.text)) fail('DISCOVERY_QUESTION_NOT_SAVED');
      // Legacy questions acquire their original version lazily; stored LIVE data is never migrated.
      const versions = question.versions ?? [{ assistantMessageId: question.assistantMessageId, text: question.text, createdAt: question.createdAt }];
      const saved = next.questions.find(q => q.assistantMessageId === source.id || q.versions?.some(v => v.assistantMessageId === source.id));
      if (saved) {
        if (saved.id !== question.id || !versions.some(v => v.assistantMessageId === source.id && v.text === operation.text)) fail('DISCOVERY_QUESTION_MESSAGE_CONFLICT');
        result = { questionId: question.id, revised: false }; break;
      }
      openCycle(item.id);
      if (question.answerState !== 'pending') fail('DISCOVERY_QUESTION_NOT_PENDING');
      const previous = message(versions.at(-1).assistantMessageId, 'assistant');
      if (source.seq <= previous.seq || source.seq <= item.startedAfterSeq) fail('DISCOVERY_REVISION_BEFORE_QUESTION');
      question.versions = [...versions, { assistantMessageId: source.id, text: operation.text, createdAt: at }];
      result = { questionId: question.id, revised: true };
      break;
    }
    case 'record_answer': {
      const item = cycle(operation.cycleId), question = next.questions.find(q => q.id === operation.questionId);
      if (!question || question.cycleId !== item.id) fail('DISCOVERY_UNKNOWN_QUESTION');
      const source = message(operation.messageId, 'user'), assistant = message(question.versions?.at(-1)?.assistantMessageId ?? question.assistantMessageId, 'assistant');
      if (source.seq <= assistant.seq) fail('DISCOVERY_ANSWER_BEFORE_QUESTION');
      if (item.status === 'open') { openCycle(item.id); bindUser(item, source.id); }
      else if (!item.userMessageIds.includes(source.id)) fail('DISCOVERY_MESSAGE_OUTSIDE_CYCLE');
      if (!question.answerMessageIds.includes(source.id)) question.answerMessageIds.push(source.id);
      question.answerState = 'answered';
      const ended = item.status === 'open' && question.number === MAX_CYCLE_QUESTIONS;
      if (ended) complete(item, 'question_limit');
      result = { questionId: question.id, cycleEnded: ended };
      break;
    }
    case 'record_admission': {
      const item = cycle(operation.cycleId);
      message(operation.sourceMessageId, 'user');
      if (!item.userMessageIds.includes(operation.sourceMessageId)) fail('DISCOVERY_MESSAGE_OUTSIDE_CYCLE');
      if (!kinds.includes(operation.kind) || !(operation.category === null || categories.includes(operation.category))
        || typeof operation.accepted !== 'boolean') fail('DISCOVERY_INVALID_ADMISSION_SIGNAL');
      const ended = item.status === 'open' && operation.accepted && operation.kind === 'add'
        && ['notWorking', 'shouldBe'].includes(operation.category);
      if (ended) {
        openCycle(item.id);
        item.finding = { operationKey: operation.key, sourceMessageId: operation.sourceMessageId, category: operation.category };
        complete(item, 'finding');
      }
      result = { cycleId: item.id, cycleEnded: ended };
      break;
    }
    case 'interrupt_cycle': {
      const item = openCycle(operation.cycleId); requireText(operation.reason);
      endCycle(item, 'interrupted', operation.reason);
      next.phase = 'awaiting_selection'; next.activeId = null; next.currentCycleId = null;
      result = { cycleId: item.id };
      break;
    }
    case 'await_selection': {
      const item = next.cycles.find(c => c.id === next.currentCycleId);
      if (item?.status === 'open') endCycle(item, 'interrupted', 'user_direction');
      next.phase = 'awaiting_selection'; next.activeId = null; next.currentCycleId = null;
      result = { awaitingSelection: true };
      break;
    }
    case 'stop': {
      if (!stopReasons.includes(operation.reason)) fail('DISCOVERY_INVALID_STOP_REASON');
      if (next.stop && next.stop.reason !== operation.reason) fail('DISCOVERY_STOP_REASON_CONFLICT');
      if (!next.stop) {
        const item = next.cycles.find(c => c.id === next.currentCycleId);
        if (item?.status === 'open') endCycle(item, 'stopped', operation.reason);
        next.stop = { reason: operation.reason, at }; next.phase = 'stopped';
      }
      result = { stopped: true, reason: next.stop.reason };
      break;
    }
  }
  next.history.push({ key: operation.key, operation: structuredClone(operation), result: structuredClone(result), at });
  return { memory: next, result };
}

export function discoveryView(memory) {
  checkMemory(memory);
  const view = structuredClone(memory);
  view.items = view.items.map(item => {
    const cycles = view.cycles.filter(c => c.perspectiveId === item.id);
    const last = cycles.filter(c => c.status === 'completed').at(-1);
    const active = cycles.some(c => c.id === view.currentCycleId && c.status === 'open') && view.phase === 'exploring';
    const status = active ? 'active' : !last ? 'available'
      : last.finding ? 'explored_with_finding' : 'explored_without_finding';
    return { ...item, status, cycleIds: cycles.map(c => c.id), lastCompletedCycleId: last?.id ?? null };
  });
  return view;
}

// Opt-in storage primitive only. No caller in v3/Human LIVE; no implicit legacy migration.
export async function transactDiscovery(store, sessionId, operation, options = {}) {
  return store.transact(sessionId, state => {
    if (!state?.phase2b?.discovery) fail('DISCOVERY_NOT_INITIALIZED');
    const current = state.phase2b.discovery;
    const output = applyDiscoveryOperation(current, operation, { ...options, messages: state.messages });
    if (isDeepStrictEqual(current, output.memory)) return { state, value: output.result, write: false };
    state.phase2b.discovery = output.memory;
    return { state, value: output.result };
  });
}
