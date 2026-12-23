import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { applyClassification } from '../../src/engine2-light/memory.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { cases, MODELS, LIMITS, manifestFor, verifyApproval, digest, fail } from './config.mjs';
import { ComparisonProvider, transportBody, reservationFor, checkAccess, usageCost } from './provider.mjs';

export async function writeJson(file, data) {
  const temporary = `${file}.${randomUUID()}.tmp`, handle = await fs.open(temporary, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(data, null, 2) + '\n'); await handle.sync(); }
  finally { await handle.close(); }
  await fs.rename(temporary, file);
  const dir = await fs.open(path.dirname(file), 'r');
  try { await dir.sync(); } finally { await dir.close(); }
}
const read = async file => JSON.parse(await fs.readFile(file));
const projection = s => ({ records: s.records, changes: s.changes, tensions: s.tensions });
const matrix = (s, status) => Object.fromEntries(['asIs', 'notWorking', 'shouldBe'].map(c => [c, s.records.filter(r => r.category === c && r.status === status)]));
const stripDiagnostics = s => { const { memoryDiagnostics, ...state } = s; return state; };

export async function preflight(outDir) {
  const manifest = await manifestFor(), frozen = await cases(), rows = [];
  for (const c of frozen) for (const model of MODELS) {
    const request = buildClassifierRequest(c.state, c.message, LIMITS), body = transportBody(request, model.id);
    const reservation = reservationFor(body);
    if (reservation.requestBytes > LIMITS.maxRequestBytes) throw fail('REQUEST_LIMIT');
    const inputEstimate = Math.ceil(reservation.requestBytes / 3);
    // Cost scenarios, not a prediction of reasoning length. Charge all input as cache writes for Astra.
    const estimates = Object.fromEntries([1000, 4000, 10000].map(outputTokens => [outputTokens,
      (inputEstimate * Math.max(model.pricing.input, model.pricing.cacheWrite) + outputTokens * model.pricing.output) / 1e6]));
    rows.push({ caseId: c.id, model: model.id, requestHash: digest(request), requestBytes: reservation.requestBytes,
      inputEstimate, estimatesUsd: estimates, reservedUsd: reservation.usd });
  }
  const result = { manifest, scopeHash: digest(manifest), calls: 10, rows,
    estimatesUsd: Object.fromEntries([1000, 4000, 10000].map(n => [n, rows.reduce((sum, r) => sum + r.estimatesUsd[n], 0)])),
    reservationSumUsd: rows.reduce((sum, r) => sum + r.reservedUsd, 0),
    accounting: 'UTF-8 bytes/3 estimate; reservation bytes+4096; output includes reasoning once; no invoice guarantee' };
  await fs.mkdir(outDir); // Never overwrite a historical preparation.
  await writeJson(path.join(outDir, 'preflight.json'), result);
  await writeJson(path.join(outDir, 'approval.NOT-APPROVED.json'), {
    approved: false, scopeHash: result.scopeHash, models: manifest.models, maxCalls: 10, maxUsd: 10, runDirectory: null,
  });
  await writeJson(path.join(outDir, 'references.json'), await read(new URL('./references.json', import.meta.url)));
  return result;
}

export async function runExperiment({ outDir, mode = 'offline', approval, apiKey, fetchImpl,
  providerFactory = () => ({ generate: async () => ({ content: '{"items":[],"tensions":[]}' }) }) }) {
  if (!['offline', 'live'].includes(mode)) throw fail('INVALID_MODE');
  const manifest = await manifestFor(), frozen = await cases();
  if (mode === 'live') {
    verifyApproval(approval, manifest, outDir);
    if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
  }
  await fs.mkdir(outDir);
  await writeJson(path.join(outDir, 'manifest.json'), { manifest, scopeHash: digest(manifest), mode, approval: approval ?? null });
  const budget = { maxCalls: 10, maxUsd: mode === 'live' ? approval.maxUsd : 0, calls: 0, committedUsd: 0 };
  const summary = { status: 'running', mode, processed: 0, stopReason: null, budget, results: [],
    totals: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, usd: 0, latencyMs: 0 },
    unknownUsageCalls: 0, semanticVerdict: 'requires-human-review' };
  await writeJson(path.join(outDir, 'summary.json'), summary);
  const references = await read(new URL('./references.json', import.meta.url));
  try {
    if (mode === 'live') {
      const access = await checkAccess(apiKey, fetchImpl);
      await writeJson(path.join(outDir, 'access.json'), access);
      if (access.length !== 2 || access.some(r => r.status !== 'available')) {
        summary.status = 'stopped'; summary.stopReason = 'MODEL_ACCESS_CHECK_FAILED';
        await writeJson(path.join(outDir, 'summary.json'), summary); return summary;
      }
    }
    suite: for (const c of frozen) for (const model of MODELS) {
      const key = `${c.id}--${model.id}`, dir = path.join(outDir, key);
      await fs.mkdir(dir);
      const store = new FileSessionStore(path.join(dir, 'sessions'));
      await store.transact(c.state.id, current => {
        if (current) throw fail('FIXTURE_STORE_NOT_EMPTY');
        return { state: structuredClone(c.state), value: null };
      });
      const events = [];
      let persistenceFailure = false;
      const provider = mode === 'live' ? new ComparisonProvider({ apiKey, model: model.id, budget, fetchImpl,
        onEvent: async event => {
          try { events.push(structuredClone(event)); await writeJson(path.join(dir, 'transport.json'), events); }
          catch (e) { persistenceFailure = true; throw e; }
        } }) : providerFactory(c, model);
      const service = new LightMemoryService({ store, provider, limits: LIMITS });
      const auth = { sessionId: c.state.id, ownerId: c.state.ownerId };
      const before = await service.getSession(auth);
      await writeJson(path.join(dir, 'before.json'), before);
      const attempt = await service.analyzeMessage({ ...auth, messageId: c.message.id });
      const after = await service.getSession(auth), event = events.at(-1) ?? null;
      const changes = after.changes.slice(before.changes.length);
      const records = after.records.filter(r => !before.records.some(old => old.id === r.id));
      const tensions = after.tensions.filter(r => !before.tensions.some(old => old.id === r.id));
      const result = { caseId: c.id, model: model.id, message: c.message, attempt, raw: attempt.raw,
        beforeHash: digest(before), afterHash: digest(after), generatedIds: [...records.map(r => r.id), ...tensions.map(r => r.id)],
        admissionAt: changes[0]?.at ?? tensions[0]?.createdAt ?? attempt.finishedAt,
        appliedOperations: changes, activeMatrix: matrix(after, 'active'), pending: matrix(after, 'needs_clarification'),
        correctionHistory: after.changes.filter(change => change.from !== null), transport: event,
        review: { verdict: 'unreviewed', criteria: [...references.global, ...references.cases[c.id].criteria]
          .map(criterion => ({ criterion, verdict: null, evidence: null })), reference: references.cases[c.id].reference } };
      await writeJson(path.join(dir, 'after.json'), after);
      await writeJson(path.join(dir, 'result.json'), result);
      summary.processed++;
      summary.results.push({ key, status: attempt.status, admissionErrors: attempt.diagnostics?.errors ?? [],
        sent: event?.sent ?? false, transportStatus: event?.status ?? null,
        transportError: event?.error ?? null, usage: event?.billed ?? null, latencyMs: event?.elapsedMs ?? attempt.elapsedMs });
      if (persistenceFailure || event?.error || (attempt.status === 'failed' && attempt.raw === null)) {
        summary.status = 'stopped'; summary.stopReason = persistenceFailure ? 'DIAGNOSTIC_WRITE_FAILED'
          : event?.error ?? 'CLASSIFIER_PROVIDER_FAILURE'; break suite;
      }
      await writeJson(path.join(outDir, 'summary.json'), summary);
    }
    if (summary.status === 'running') summary.status = 'completed';
  } catch {
    summary.status = 'stopped'; summary.stopReason = 'LOCAL_HARNESS_FAILURE';
  }
  for (const row of summary.results) {
    for (const key of ['inputTokens', 'outputTokens', 'cachedTokens', 'cacheWriteTokens', 'reasoningTokens', 'usd'])
      summary.totals[key] += row.usage?.[key] ?? 0;
    summary.totals.latencyMs += row.latencyMs ?? 0;
  }
  summary.unknownUsageCalls = summary.results.filter(row => row.sent && !row.usage).length;
  await writeJson(path.join(outDir, 'summary.json'), summary);
  return summary;
}

export async function replay(outDir) {
  const saved = await read(path.join(outDir, 'manifest.json')), manifest = await manifestFor();
  if (saved.scopeHash !== digest(manifest) || digest(saved.manifest) !== saved.scopeHash) throw fail('REPLAY_CODE_OR_SCOPE_CHANGED');
  const summary = await read(path.join(outDir, 'summary.json'));
  const result = { cases: 0, mismatches: [], incomplete: [], semanticVerdict: 'not-evaluated-by-replay' };
  const directories = await fs.readdir(outDir);
  const frozen = await cases();
  for (const c of frozen) for (const model of MODELS) {
    const key = `${c.id}--${model.id}`, dir = path.join(outDir, key);
    if (!directories.includes(key)) { if (summary.status === 'completed') result.incomplete.push(key); continue; }
    if (!(await fs.readdir(dir)).includes('result.json')) { result.incomplete.push(key); continue; }
    const [row, before, after] = await Promise.all(['result', 'before', 'after'].map(name => read(path.join(dir, `${name}.json`))));
    const check = (ok, field) => { if (!ok) result.mismatches.push({ key, field }); };
    check(row.beforeHash === digest(before) && row.afterHash === digest(after), 'snapshot-hashes');
    check(digest(stripDiagnostics(before)) === digest(c.state), 'frozen-state');
    check(digest(row.message) === digest(c.message), 'message');
    check(digest(row.attempt.request) === digest(buildClassifierRequest(c.state, c.message, LIMITS)), 'request');
    if (row.raw !== null) {
      const ids = [...row.generatedIds];
      const applied = applyClassification(before, c.message, row.raw, { id: () => {
        if (!ids.length) throw fail('REPLAY_MISSING_ID'); return ids.shift();
      }, now: row.admissionAt });
      check(ids.length === 0 && digest(projection(applied.state)) === digest(projection(after)), 'admission-state');
      check(digest(applied.diagnostics) === digest(row.attempt.diagnostics) && applied.status === row.attempt.status, 'admission-diagnostics');
    } else check(digest(projection(before)) === digest(projection(after)), 'failed-no-write');
    check(digest(before.messages) === digest(after.messages), 'unchanged-history');
    check(digest(matrix(after, 'active')) === digest(row.activeMatrix) && digest(matrix(after, 'needs_clarification')) === digest(row.pending), 'matrices');
    check(digest(after.changes.slice(before.changes.length)) === digest(row.appliedOperations), 'operations');
    check(digest(after.classifications[c.message.id]) === digest(row.attempt), 'saved-attempt');
    check(digest(await read(path.join(dir, 'sessions', `${c.state.id}.json`))) === digest(stripDiagnostics(after)), 'durable-session');
    if (row.transport) {
      const events = await read(path.join(dir, 'transport.json'));
      check(digest(events.at(-1)) === digest(row.transport), 'transport-log');
      check(digest(row.transport.body) === digest(transportBody(row.attempt.request, model.id)), 'body');
      if (row.transport.billed) check(digest(usageCost(row.transport.usage, model.id)) === digest(row.transport.billed), 'cost');
      if (row.transport.status === 'completed') check(row.transport.actualModel === model.id && row.transport.raw === row.raw, 'actual-model-and-raw');
      if (row.transport.apiResponse) {
        const api = row.transport.apiResponse;
        check(digest(api.usage ?? null) === digest(row.transport.usage) && api.model === row.transport.actualModel, 'api-usage-and-model');
        const raw = api.output.filter(i => i.type === 'message').flatMap(i => i.content ?? [])
          .filter(i => i.type === 'output_text').map(i => i.text).join('');
        check(raw === row.transport.raw, 'api-raw');
      }
    }
    result.cases++;
  }
  if (result.cases !== summary.processed || summary.results.length !== summary.processed) result.mismatches.push({ field: 'summary-count' });
  if (summary.status === 'running') result.incomplete.push('unfinished-run');
  return result;
}
