import { createHash, randomUUID } from 'node:crypto';
import { VERSION } from './contract.mjs';
import { LightError } from './store.mjs';
import { buildClassifierRequest, classify } from './classifier.mjs';
import { applyClassification, memoryDiagnostics } from './memory.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const required = value => { if (typeof value !== 'string' || !value.trim()) throw new LightError('NONEMPTY_STRING_REQUIRED'); };
const authorize = (state, ownerId) => {
  if (!state || state.ownerId !== ownerId) throw new LightError('SESSION_NOT_FOUND');
};
const failureCode = error => [
  'CONTEXT_LIMIT', 'CLASSIFIER_PROVIDER_REQUIRED', 'INVALID_TIMEOUT', 'CLASSIFIER_TIMEOUT',
  'EMPTY_CLASSIFIER_RESPONSE', 'RESPONSE_LIMIT',
].includes(error?.code) ? error.code : 'CLASSIFIER_PROVIDER_ERROR';

export class LightMemoryService {
  constructor({ store, provider, limits = {}, clock = () => new Date().toISOString(), captureAdmittedAdds = false }) {
    this.store = store; this.provider = provider; this.limits = limits; this.clock = clock;
    this.captureAdmittedAdds = captureAdmittedAdds;
  }
  async createSession({ ownerId, key }) {
    required(ownerId); required(key);
    const sessionId = `light_${hash([ownerId, key])}`;
    return this.store.transact(sessionId, state => {
      if (state) { authorize(state, ownerId); return { state, value: state, write: false }; }
      state = { id: sessionId, ownerId, version: VERSION, createdAt: this.clock(),
        messages: [], records: [], changes: [], tensions: [], classifications: {}, messageKeys: {} };
      return { state, value: state };
    });
  }
  async getSession({ sessionId, ownerId }) {
    const state = await this.store.read(sessionId); authorize(state, ownerId);
    return { ...state, memoryDiagnostics: memoryDiagnostics(state) };
  }
  async appendMessage({ sessionId, ownerId, key, role, text }) {
    required(key); required(text);
    if (!['user', 'assistant'].includes(role)) throw new LightError('INVALID_ROLE');
    // Byte/text preservation: trim is used only for emptiness, never for storage or keys.
    const fingerprint = hash([role, text]), keyHash = hash(key);
    return this.store.transact(sessionId, state => {
      authorize(state, ownerId);
      const previous = state.messageKeys[keyHash];
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new LightError('IDEMPOTENCY_CONFLICT');
        return { state, value: state.messages.find(m => m.id === previous.messageId), write: false };
      }
      const message = { id: randomUUID(), sessionId, role, text, seq: state.messages.length + 1, createdAt: this.clock() };
      state.messages.push(message);
      state.messageKeys[keyHash] = { fingerprint, messageId: message.id };
      return { state, value: message };
    });
  }
  async analyzeMessage({ sessionId, ownerId, messageId }) {
    // Durable claim precedes any provider call; model work never holds the file lock.
    const claim = await this.store.transact(sessionId, state => {
      authorize(state, ownerId);
      const message = state.messages.find(m => m.id === messageId && m.role === 'user');
      if (!message) throw new LightError('USER_MESSAGE_NOT_FOUND');
      const previous = state.classifications[messageId];
      if (previous) return { state, value: { previous }, write: false };
      const inFlight = Object.values(state.classifications).find(a => ['processing', 'response_saved'].includes(a.status));
      if (inFlight) throw new LightError('SESSION_ANALYSIS_IN_PROGRESS');
      const earlier = state.messages.find(m => m.role === 'user' && m.seq < message.seq && !state.classifications[m.id]);
      if (earlier) throw new LightError('EARLIER_MESSAGE_PENDING');
      const attempt = { id: randomUUID(), messageId, status: 'processing', startedAt: this.clock(),
        inputThroughSeq: message.seq, version: VERSION, raw: null, diagnostics: null };
      state.classifications[messageId] = attempt;
      try {
        attempt.request = buildClassifierRequest(state, message, this.limits);
      } catch (error) {
        attempt.status = 'failed'; attempt.finishedAt = this.clock();
        attempt.diagnostics = { errors: [{ code: failureCode(error), path: '' }], completenessVerified: false };
        return { state, value: { previous: attempt } };
      }
      return { state, value: { attempt } };
    });
    if (claim.previous) {
      // A crash after persisting the response can resume admission, never another model call.
      if (claim.previous.status === 'response_saved') return this.commitSavedResponse({ sessionId, ownerId, messageId });
      return claim.previous;
    }
    const started = performance.now();
    let result;
    try { result = await classify(this.provider, claim.attempt.request, this.limits); }
    catch (error) {
      return this.store.transact(sessionId, state => {
        authorize(state, ownerId);
        const attempt = state.classifications[messageId];
        attempt.status = 'failed'; attempt.finishedAt = this.clock();
        attempt.elapsedMs = Math.round(performance.now() - started);
        // Never serialize arbitrary provider errors (may contain headers or secrets).
        attempt.diagnostics = { errors: [{ code: failureCode(error), path: '' }], completenessVerified: false };
        return { state, value: attempt };
      });
    }
    await this.store.transact(sessionId, state => {
      authorize(state, ownerId);
      const attempt = state.classifications[messageId];
      attempt.raw = result.content;
      attempt.usage = result.usage; attempt.model = result.model; attempt.providerRequestId = result.requestId;
      attempt.elapsedMs = Math.round(performance.now() - started);
      attempt.status = 'response_saved';
      return { state, value: null };
    });
    return this.commitSavedResponse({ sessionId, ownerId, messageId });
  }
  async commitSavedResponse({ sessionId, ownerId, messageId }) {
    return this.store.transact(sessionId, state => {
      authorize(state, ownerId);
      const attempt = state.classifications[messageId];
      if (!attempt) throw new LightError('CLASSIFICATION_NOT_FOUND');
      if (attempt.status !== 'response_saved') return { state, value: attempt, write: false };
      // Never admit an old saved response under changed operation semantics after a restart.
      if (attempt.version !== VERSION) throw new LightError('CLASSIFIER_VERSION_MISMATCH');
      const message = state.messages.find(m => m.id === messageId);
      const admittedAdds = [];
      const applied = applyClassification(state, message, attempt.raw, { id: randomUUID, now: this.clock(),
        ...(this.captureAdmittedAdds ? { onAdmittedAdd: event => admittedAdds.push(event) } : {}) });
      const finished = applied.state.classifications[messageId];
      if (this.captureAdmittedAdds) finished.admittedAdds = admittedAdds;
      finished.status = applied.status; finished.diagnostics = applied.diagnostics; finished.finishedAt = this.clock();
      return { state: applied.state, value: finished };
    });
  }
}
