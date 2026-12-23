import { schemas, commonInstructions, variantInstructions, VERSION } from './contracts.mjs';
import { publicMemory, selector } from './memory.mjs';
import { referenceTimeline } from './scenarios.mjs';

export const MODEL = 'gpt-4.1-mini-2025-04-14';
export const PRICING = { inputPerMillionUsd: 0.40, cachedInputPerMillionUsd: 0.10, outputPerMillionUsd: 1.60,
  checkedOn: '2026-10-11', source: 'https://developers.openai.com/api/docs/models/gpt-4.1-mini' };
export const LIMITS = { maxOutputTokens: 6000, maxRequestBytes: 160000, timeoutMs: 60000 };
export const cost = (input, output, cached = 0) => ((input - cached) * PRICING.inputPerMillionUsd + cached * PRICING.cachedInputPerMillionUsd + output * PRICING.outputPerMillionUsd) / 1e6;

export function buildRequest({ variant, state, transcript, turn, contextMode, limits = LIMITS }) {
  if (!['full', 'window4'].includes(contextMode)) throw new Error('INVALID_CONTEXT_MODE');
  const visible = contextMode === 'full' ? transcript : transcript.filter(m => m.turn >= Math.max(1, turn - 3));
  const body = {
    model: MODEL, temperature: 0, max_completion_tokens: limits.maxOutputTokens, stream: false, store: false,
    messages: [
      { role: 'system', content: commonInstructions + '\n' + variantInstructions[variant] },
      { role: 'user', content: JSON.stringify({ currentTurn: turn, contextMode, transcript: visible, memory: publicMemory(state, variant) }) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: `memory_${variant}_v1`, strict: true, schema: schemas[variant] } },
  };
  const bodyText = JSON.stringify(body), requestBytes = Buffer.byteLength(bodyText);
  // Conservative local reservation, not an exact tokenizer or an API spend guarantee.
  const inputReservationTokens = requestBytes + 4096;
  return { body, requestBytes, schemaBytes: Buffer.byteLength(JSON.stringify(schemas[variant])),
    estimatedInputTokens: Math.ceil(requestBytes / 3), inputReservationTokens,
    reservationUsd: cost(inputReservationTokens, limits.maxOutputTokens), version: VERSION };
}

// This provider intentionally knows authored annotations. Only offline plumbing uses it.
// No gold annotations are passed to OpenAIProvider or included by buildRequest.
export class ControlledProvider {
  constructor({ scenario, variant, profile = 'baseline' }) { this.scenario = scenario; this.variant = variant; this.profile = profile; this.calls = 0; }
  async generate(request, { turn, state }) {
    this.calls++;
    const a = this.scenario.turns[turn - 1].annotations;
    const timeline = referenceTimeline(this.scenario), reference = timeline[turn - 1];
    const find = (column, text) => state.matrix[column].find(r => r.text === text) || timeline[turn - 2]?.matrix[column].find(r => r.text === text);
    const response = { assistantMessage: 'Kontrolowany tekst fixture; jakość pytań nie jest oceniana jako wynik LLM.', signals: reference.signals,
      planReadiness: { recommendation: 'continue', reason: 'Fixture nie ocenia gotowości merytorycznej.', risks: [] } };
    const additions = (a.add || []).map(x => ({ column: x.column, record: { ...x.record, sourceTurns: [turn] } }));
    if (this.variant === 'A') response.snapshot = structuredClone(reference.matrix);
    if (this.variant === 'B') response.operations = [
      ...additions.map(x => ({ type: 'add', ...x })),
      ...(a.replace || []).map(x => ({ type: 'update', id: find(x.column, x.oldText)?.id || 'missing-fixture-target', column: x.column,
        record: reference.matrix[x.column].find(r => r.text === x.record.text) })),
    ];
    if (this.variant === 'C') {
      response.additions = additions; response.corrections = [];
      if (a.propose) response.corrections.push({ description: a.propose.description, target: selector(a.propose.column, find(a.propose.column, a.propose.oldText)), replacement: null, resolution: 'pending', clarificationTurn: null });
      for (const x of a.replace || []) response.corrections.push({ description: x.description || `Korekta: ${x.oldText}`, target: selector(x.column, find(x.column, x.oldText)),
        replacement: reference.matrix[x.column].find(r => r.text === x.record.text), resolution: 'confirmed', clarificationTurn: turn });
      if (a.dismiss) { const pending = state.pending.find(p => p.description === a.dismiss); response.corrections.push({ description: a.dismiss, target: pending.target, replacement: null, resolution: 'dismissed', clarificationTurn: turn }); }
    }
    // Uniform fault: at checkpoint turn 4 forget to mention the oldest existing fact.
    // An omission is destructive only for a full replacement. Deliberately not a quality benchmark.
    if (this.profile === 'omission' && turn === 4 && this.variant === 'A') {
      const c = Object.keys(response.snapshot).find(c => response.snapshot[c].some(r => r.sourceTurns.includes(1)));
      if (c) response.snapshot[c] = response.snapshot[c].filter(r => !r.sourceTurns.includes(1));
    }
    return { content: JSON.stringify(response), usage: null, model: 'controlled-provider', requestId: null, finishReason: 'stop' };
  }
}

export class OpenAIProvider {
  constructor({ apiKey, fetchImpl = globalThis.fetch, timeoutMs = LIMITS.timeoutMs }) {
    if (!apiKey) throw new Error('OPENAI_API_KEY_REQUIRED');
    this.apiKey = apiKey; this.fetchImpl = fetchImpl; this.timeoutMs = timeoutMs;
  }
  async generate(request) {
    const controller = new AbortController();
    let timer;
    const work = async () => {
      const response = await this.fetchImpl('https://api.openai.com/v1/chat/completions', {
        method: 'POST', headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body), signal: controller.signal,
      });
      const requestId = response.headers.get('x-request-id');
      if (!response.ok) throw Object.assign(new Error('API_ERROR'), { diagnostic: { status: response.status, requestId } });
      const body = await response.json();
      const choice = body.choices?.[0];
      const common = { usage: body.usage || null, model: body.model || MODEL, requestId, finishReason: choice?.finish_reason || null };
      if (choice?.message?.refusal) return { ...common, content: null, error: 'MODEL_REFUSAL' };
      if (choice?.finish_reason !== 'stop') return { ...common, content: choice?.message?.content || null, error: 'INCOMPLETE_RESPONSE' };
      if (typeof choice?.message?.content !== 'string') return { ...common, content: null, error: 'EMPTY_RESPONSE' };
      return { ...common, content: choice.message.content };
    };
    try {
      return await Promise.race([work(), new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('TIMEOUT')); }, this.timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
}
