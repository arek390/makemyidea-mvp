import { randomUUID } from 'node:crypto';
import { validate } from '../../src/engine2-light/contract.mjs';

export const PROBLEM_VERSION = 'engine2-light-problems-1';
const string = { type: 'string' };
const strings = { type: 'array', items: string };
const enumeration = (...values) => ({ type: 'string', enum: values });
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const fields = { kind: enumeration('problem', 'contradiction'), description: string,
  sourceMessageIds: strings, readiness: enumeration('needs_exploration', 'ready'), missing: strings, rationale: string };
export const changeSchemas = {
  add: object({ op: enumeration('add'), ...fields }),
  update: object({ op: enumeration('update'), targetId: string, ...fields }),
  withdraw: object({ op: enumeration('withdraw'), targetId: string, sourceMessageIds: strings, reason: string }),
};
// v3 stores problem descriptions and open issues without a readiness decision.
export const changeSchemasV3 = Object.fromEntries(Object.entries(changeSchemas).map(([op, schema]) => {
  const { readiness, ...properties } = schema.properties;
  return [op, object(properties)];
}));
export const questionSchema = { anyOf: [object({ purpose: string, expectedImpact: string }), { type: 'null' }] };
export const questionSchemaV3 = { anyOf: [object({ text: { type: 'string', minLength: 1 },
  purpose: string, expectedImpact: string }), { type: 'null' }] };
export const facilitatorSchema = object({ reply: string,
  changes: { type: 'array', items: { anyOf: Object.values(changeSchemas) } }, question: questionSchema });
export const emptyProblems = () => ({ version: PROBLEM_VERSION, items: [], history: [], admissions: {} });
const nonempty = value => typeof value === 'string' && Boolean(value.trim());

export function composeAssistantText(reply, question) {
  // Exact text deduplication only. No inference from punctuation or question semantics.
  if (question === null || reply.includes(question.text)) return reply;
  return `${reply}\n\n${question.text}`;
}

// Technical admission only. No inference of sources, meaning, readiness or similarity.
// Called inside the durable session transaction. One idempotency receipt per facilitator turn.
export function admitProblems(state, turnId, messageId, raw) {
  const memory = state.phase2b.problems ??= emptyProblems();
  if (memory.admissions[turnId]) {
    if (memory.admissions[turnId].raw !== raw) throw new Error('FACILITATOR_REPLAY_CONFLICT');
    return memory.admissions[turnId];
  }
  const result = { turnId, messageId, version: PROBLEM_VERSION, raw, reply: null, question: null,
    applied: [], rejected: [], errors: [], createdAt: new Date().toISOString() };
  memory.admissions[turnId] = result;
  let value;
  try { value = JSON.parse(raw); } catch { result.errors.push({ code: 'FACILITATOR_INVALID_JSON' }); return result; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    result.errors.push({ code: 'FACILITATOR_INVALID_ENVELOPE' }); return result;
  }
  // A valid reply survives independently rejected metadata/operations; never repair model text.
  if (nonempty(value.reply)) result.reply = value.reply;
  else result.errors.push({ code: 'FACILITATOR_INVALID_REPLY' });
  for (const key of Object.keys(value).filter(k => ![...['reply', 'changes', 'question'], ...(state.phase2b.facilitatorContract === 'v3' ? ['perspective'] : [])].includes(k))) {
    result.errors.push({ code: 'FACILITATOR_EXTRA_FIELD', path: `/${key}` });
  }
  const v3 = state.phase2b.facilitatorContract === 'v3';
  if (!validate(value.question, v3 ? questionSchemaV3 : questionSchema).length
    && (value.question === null || (nonempty(value.question.purpose) && nonempty(value.question.expectedImpact)
      && (!v3 || nonempty(value.question.text))))) result.question = value.question;
  else result.errors.push({ code: 'INVALID_QUESTION_DIAGNOSTIC' });
  const turn = state.phase2b.turns?.find(t => t.id === turnId);
  if (v3 && turn?.kind === 'perspective_choice' && turn.choice === 'explore' && result.question === null) {
    result.errors.push({ code: 'EXPLORE_QUESTION_REQUIRED' });
  }
  if (v3) result.assistantText = result.reply ? composeAssistantText(result.reply, result.question) : null;
  if (!Array.isArray(value.changes)) { result.errors.push({ code: 'INVALID_PROBLEM_CHANGES' }); return result; }
  const boundary = state.messages.find(m => m.id === messageId && m.role === 'user');
  const sources = new Set(state.messages.filter(m => m.role === 'user' && m.seq <= boundary?.seq).map(m => m.id));
  const targets = value.changes.map(c => c?.targetId).filter(Boolean);
  for (const [index, operation] of value.changes.entries()) {
    const reject = code => result.rejected.push({ index, operation, code, applied: false });
    const schema = (state.phase2b.facilitatorContract === 'v3' ? changeSchemasV3 : changeSchemas)[operation?.op];
    if (!schema || validate(operation, schema).length) { reject('INVALID_PROBLEM_OPERATION'); continue; }
    const refs = operation.sourceMessageIds;
    if (!refs.length || new Set(refs).size !== refs.length || refs.some(id => !sources.has(id))) {
      reject('INVALID_USER_SOURCE'); continue;
    }
    if (operation.op === 'withdraw' ? !nonempty(operation.reason)
      : !nonempty(operation.description) || !nonempty(operation.rationale) || operation.missing.some(v => !nonempty(v))) {
      reject('EMPTY_PROBLEM_FIELD'); continue;
    }
    const target = operation.op === 'add' ? null : memory.items.find(i => i.id === operation.targetId);
    if (operation.op !== 'add' && (!target || target.withdrawn)) { reject('UNKNOWN_OR_WITHDRAWN_PROBLEM'); continue; }
    if (operation.op !== 'add' && targets.filter(id => id === operation.targetId).length !== 1) {
      reject('MULTIPLE_WRITES_TO_PROBLEM'); continue;
    }
    // Exact equality only; semantic overlap belongs to the facilitator, never backend guessing.
    if (operation.op === 'add' && memory.items.some(i => !i.withdrawn && i.kind === operation.kind && i.description === operation.description)) {
      reject('EXACT_DUPLICATE_PROBLEM'); continue;
    }
    const before = target ? structuredClone(target) : null;
    let after;
    if (operation.op === 'withdraw') {
      after = { ...target, withdrawn: true, updatedAt: result.createdAt };
    } else {
      const { op, targetId, ...data } = operation;
      after = { ...data, id: target?.id ?? randomUUID(), withdrawn: false,
        createdAt: target?.createdAt ?? result.createdAt, updatedAt: result.createdAt };
    }
    if (target) memory.items[memory.items.indexOf(target)] = after;
    else memory.items.push(after);
    const change = { index, operation, id: after.id, turnId, messageId, at: result.createdAt, before, after: structuredClone(after) };
    memory.history.push(change); result.applied.push(change);
  }
  return result;
}

export function readiness(memory) {
  const items = (memory?.items ?? []).filter(i => !i.withdrawn);
  const ready = items.filter(i => i.readiness === 'ready').length;
  return { ready, needsExploration: items.length - ready, conversationReady: ready > 0,
    status: ready ? 'Gotowe do Action Planu' : items.length ? 'Pogłębianie' : 'Rozpoznawanie problemu' };
}
