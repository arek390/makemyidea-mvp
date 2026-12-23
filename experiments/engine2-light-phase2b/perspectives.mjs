import { randomUUID } from 'node:crypto';
import { validate } from '../../src/engine2-light/contract.mjs';
import { facilitatorSchema, changeSchemasV3, questionSchemaV3 } from './problems.mjs';

export const PERSPECTIVE_VERSION = 'light-perspectives-1';
const string = { type: 'string' }, nullable = schema => ({ anyOf: [schema, { type: 'null' }] });
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const perspectiveSchema = object({
  relation: { type: 'string', enum: ['initialize', 'continue', 'deepen', 'different'] },
  activeId: nullable(string), name: nullable(string), purpose: nullable(string), rationale: string,
  alternative: nullable(object({ existingId: nullable(string), name: string, purpose: string, contrast: string,
    evidenceMessageIds: { type: 'array', items: string }, renewedReason: nullable(string), userDirectionQuote: nullable(string) })),
});
export const facilitatorSchemaV3 = object({ ...facilitatorSchema.properties,
  changes: { type: 'array', items: { anyOf: Object.values(changeSchemasV3) } },
  question: questionSchemaV3, perspective: perspectiveSchema });
// Explore starts a selected perspective with a question; ordinary turns/Continue remain nullable.
export const facilitatorExploreSchemaV3 = object({ ...facilitatorSchemaV3.properties,
  question: questionSchemaV3.anyOf[0] });
export const facilitatorSchemaForControl = control => control?.choice === 'explore'
  ? facilitatorExploreSchemaV3 : facilitatorSchemaV3;
export const emptyPerspectives = () => ({ version: PERSPECTIVE_VERSION, items: [], activeId: null,
  round: { number: 1, answerIds: [] }, countedMessageIds: [], offer: null, decisions: [], admissions: {} });
const nonempty = s => typeof s === 'string' && Boolean(s.trim());

// No text similarity or semantic inference. Meaning/identity belongs to Mini.
export function admitPerspective(state, turn, value, raw, { id = randomUUID, at = new Date().toISOString() } = {}) {
  const memory = state.phase2b.perspectives;
  if (memory.admissions[turn.id]) {
    if (memory.admissions[turn.id].raw !== raw) throw new Error('PERSPECTIVE_REPLAY_CONFLICT');
    return memory.admissions[turn.id];
  }
  const receipt = { turnId: turn.id, raw, at, errors: [], counted: false, relation: value?.relation ?? null,
    createdIds: [], offeredId: null, assessment: value ?? null };
  const reject = code => { receipt.errors.push({ code, applied: false }); return memory.admissions[turn.id] = receipt; };
  if (validate(value, perspectiveSchema).length || !nonempty(value.rationale)) return reject('INVALID_PERSPECTIVE');
  const message = state.messages.find(m => m.id === turn.messageId && m.role === 'user');
  if (!message) return reject('INVALID_PERSPECTIVE_BOUNDARY');
  if (!memory.activeId) {
    if (turn.kind === 'perspective_choice' || value.relation !== 'initialize' || value.activeId !== null
      || !nonempty(value.name) || !nonempty(value.purpose)) return reject('PERSPECTIVE_INITIALIZATION_REQUIRED');
  } else if (value.relation === 'initialize' || value.activeId !== memory.activeId || value.name !== null || value.purpose !== null) {
    return reject('INVALID_ACTIVE_PERSPECTIVE');
  }
  // Invalid alternative must not discard an independently valid observation/counter.
  if (!memory.activeId) {
    const item = { id: id(), name: value.name, purpose: value.purpose, createdAt: at };
    memory.items.push(item); memory.activeId = item.id; receipt.createdIds.push(item.id);
  }
  const openingId = state.messages.find(m => m.role === 'user')?.id;
  if (turn.kind !== 'perspective_choice' && message.id !== openingId
    && ['continue', 'deepen'].includes(value.relation) && !memory.countedMessageIds.includes(message.id)) {
    memory.round.answerIds.push(message.id); memory.countedMessageIds.push(message.id); receipt.counted = true;
  }
  const alt = value.alternative;
  if (alt) {
    // Mini judges explicit intent; exact evidence only verifies its provenance.
    // Neither a different relation nor a source ID alone grants the early offer.
    const userDirected = value.relation === 'different' && nonempty(alt.userDirectionQuote)
      && alt.evidenceMessageIds.includes(message.id) && message.text.includes(alt.userDirectionQuote);
    if (turn.kind === 'perspective_choice') receipt.errors.push({ code: 'PERSPECTIVE_OFFER_NOT_DUE', applied: false });
    else if (memory.offer) receipt.errors.push({ code: 'PERSPECTIVE_OFFER_PENDING', applied: false });
    else {
      const target = alt.existingId === null ? null : memory.items.find(i => i.id === alt.existingId);
      const sources = state.messages.filter(m => m.role === 'user' && m.seq <= message.seq);
      const declined = memory.decisions.filter(d => d.choice === 'continue' && d.targetId === alt.existingId).at(-1);
      let error = null;
      if (alt.existingId !== null && (!target || target.id === memory.activeId)) error = 'INVALID_ALTERNATIVE_REFERENCE';
      else if (![alt.name, alt.purpose, alt.contrast].every(nonempty) || !alt.evidenceMessageIds.length
        || new Set(alt.evidenceMessageIds).size !== alt.evidenceMessageIds.length
        || alt.evidenceMessageIds.some(ref => !sources.some(m => m.id === ref))) error = 'INVALID_ALTERNATIVE_EVIDENCE';
      else if (alt.userDirectionQuote !== null && !userDirected) error = 'INVALID_USER_DIRECTION_EVIDENCE';
      else if (!userDirected && memory.round.answerIds.length < 3) error = 'PERSPECTIVE_OFFER_NOT_DUE';
      else if (declined && (!nonempty(alt.renewedReason)
        || !alt.evidenceMessageIds.some(ref => sources.some(m => m.id === ref && m.seq > declined.boundarySeq)))) error = 'DECLINED_PERSPECTIVE_NEEDS_NEW_EVIDENCE';
      if (error) receipt.errors.push({ code: error, applied: false });
      else {
        const item = target ?? { id: id(), name: alt.name, purpose: alt.purpose, createdAt: at };
        if (!target) { memory.items.push(item); receipt.createdIds.push(item.id); }
        memory.offer = { id: id(), fromId: memory.activeId, targetId: item.id, turnId: turn.id,
          name: item.name, purpose: item.purpose, contrast: alt.contrast, evidenceMessageIds: alt.evidenceMessageIds,
          renewedReason: alt.renewedReason, userDirectionQuote: alt.userDirectionQuote, at };
        receipt.offeredId = memory.offer.id;
      }
    }
  }
  memory.admissions[turn.id] = receipt;
  return receipt;
}

// Executed in the same durable transaction as claiming the control turn.
export function applyPerspectiveChoice(state, turn, at = new Date().toISOString()) {
  const memory = state.phase2b.perspectives, offer = memory?.offer;
  if (!offer || offer.id !== turn.offerId || offer.fromId !== memory.activeId
    || !['continue', 'explore'].includes(turn.choice)) throw Object.assign(new Error('STALE_PERSPECTIVE_OFFER'), { code: 'STALE_PERSPECTIVE_OFFER' });
  const decision = { turnId: turn.id, offerId: offer.id, choice: turn.choice, fromId: offer.fromId,
    targetId: offer.targetId, name: offer.name, at, boundarySeq: state.messages.at(-1)?.seq ?? 0 };
  memory.decisions.push(decision);
  if (turn.choice === 'explore') memory.activeId = offer.targetId;
  memory.round = { number: memory.round.number + 1, answerIds: [] };
  memory.offer = null;
  return decision;
}
