import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { applyClassification } from '../../src/engine2-light/memory.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { scopeCases, referenceStates, reviewSheet, controlledProvider } from './scenarios.mjs';
import { MODEL, LIMITS, PRICING, digest, usd, manifestFor, verifyApproval } from './config.mjs';
import { OpenAIClassifierProvider, transportBody, reservationFor } from './provider.mjs';

export async function writeJson(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); }
  finally { await handle.close(); }
  await fs.rename(temporary, file);
  const dir = await fs.open(path.dirname(file), 'r');
  try { await dir.sync(); } finally { await dir.close(); }
}
const projection = s => ({ records: s.records, changes: s.changes, tensions: s.tensions });
const matrix = (s, status) => Object.fromEntries(['asIs', 'notWorking', 'shouldBe'].map(c => [c, s.records.filter(r => r.status === status && r.category === c)]));

export async function runExperiment({ scope, outDir, mode = 'offline', approval = null, apiKey,
  fetchImpl, providerFactory = controlledProvider }) {
  if (!['live', 'offline'].includes(mode)) throw Error('INVALID_MODE');
  const manifest = await manifestFor(scope), cases = scopeCases(scope);
  if (mode === 'live') {
    verifyApproval(approval, manifest, outDir);
    if (!apiKey?.trim()) throw Error('OPENAI_API_KEY_REQUIRED');
  }
  await fs.mkdir(outDir); // Exclusive, NEVER overwrite/resume/reissue an existing run.
  await writeJson(path.join(outDir, 'manifest.json'), { ...manifest, scopeHash: digest(manifest), mode, approval });
  const budget = { maxCalls: manifest.maxCalls, maxUsd: mode === 'live' ? approval.maxUsd : 0, calls: 0, committedUsd: 0 };
  const summary = { mode, scope, status: 'running', stopReason: null, plannedCalls: manifest.maxCalls, processedTurns: 0,
    providerSuccesses: 0, providerFailures: 0, admissionErrors: [], unclassifiedTurns: [], cases: [],
    inputTokens: 0, outputTokens: 0, cachedTokens: 0, knownCostUsd: 0, unknownUsageCalls: 0, latencyMs: [], budget };
  await writeJson(path.join(outDir, 'summary.json'), summary);
  try {
    suite: for (const scenario of cases) {
      const dir = path.join(outDir, scenario.id); await fs.mkdir(dir);
      const references = referenceStates(scenario);
      await writeJson(path.join(dir, 'references.json'), references);
      let turnFile;
      const provider = mode === 'live' ? new OpenAIClassifierProvider({ apiKey, budget, fetchImpl,
        onEvent: e => writeJson(`${turnFile}.transport.json`, e) }) : providerFactory(scenario);
      const service = new LightMemoryService({ store: new FileSessionStore(path.join(outDir, 'sessions')), provider, limits: LIMITS });
      const session = await service.createSession({ ownerId: 'phase1b-synthetic-fixture', key: scenario.id });
      const auth = { sessionId: session.id, ownerId: session.ownerId };
      const caseSummary = { scenario: scenario.id, sessionId: session.id, turns: 0 }; summary.cases.push(caseSummary);
      for (let index = 0; index < scenario.turns.length; index++) {
        const turn = index + 1;
        turnFile = path.join(dir, String(turn).padStart(3, '0'));
        const message = await service.appendMessage({ ...auth, key: `user-${turn}`, role: 'user', text: scenario.turns[index].user });
        const before = await service.getSession(auth);
        await writeJson(`${turnFile}.before.json`, before);
        const attempt = await service.analyzeMessage({ ...auth, messageId: message.id });
        const after = await service.getSession(auth);
        const event = mode === 'live' ? structuredClone(provider.last) : null;
        const changes = after.changes.slice(before.changes.length);
        const newRecords = after.records.filter(r => !before.records.some(b => b.id === r.id));
        const newTensions = after.tensions.slice(before.tensions.length);
        const diagnostics = attempt.diagnostics;
        const record = { turn, user: message, raw: attempt.raw, attempt, transport: event, beforeHash: digest(before),
          afterHash: digest(after), projectionHash: digest(projection(after)),
          appliedOperations: changes, activeMatrix: matrix(after, 'active'), unresolved: matrix(after, 'needs_clarification'),
          correctionHistory: after.changes.filter(c => c.from !== null), rejected: diagnostics?.rejected ?? [],
          unclassified: diagnostics?.unclassified ?? [],
          generatedIds: [...newRecords.map(r => r.id), ...newTensions.map(t => t.id)],
          admissionAt: changes[0]?.at ?? newTensions[0]?.createdAt ?? attempt.finishedAt,
          review: reviewSheet(references[index]),
        };
        await writeJson(`${turnFile}.after.json`, after);
        await writeJson(`${turnFile}.json`, record);
        summary.processedTurns++; caseSummary.turns++;
        if (diagnostics?.errors?.length) summary.admissionErrors.push({ scenario: scenario.id, turn, errors: diagnostics.errors });
        if (record.unclassified.length) summary.unclassifiedTurns.push({ scenario: scenario.id, turn, count: record.unclassified.length });
        if (event) {
          if (event.sent) {
            if (event.error) summary.providerFailures++; else summary.providerSuccesses++;
            if (!event.billed) summary.unknownUsageCalls++;
          }
          if (event.billed) {
            summary.inputTokens += event.billed.inputTokens; summary.outputTokens += event.billed.outputTokens;
            summary.cachedTokens += event.billed.cachedTokens; summary.knownCostUsd += event.billed.usd;
          }
          if (event.elapsedMs !== undefined) summary.latencyMs.push(event.elapsedMs);
        }
        if (event?.error || (attempt.status === 'failed' && attempt.raw === null)) {
          summary.stopReason = event?.error ?? diagnostics?.errors?.[0]?.code ?? 'CLASSIFICATION_FAILURE';
          summary.status = 'stopped'; break suite;
        }
        await writeJson(path.join(outDir, 'summary.json'), summary);
      }
    }
    if (summary.status === 'running') summary.status = 'completed';
  } catch (error) {
    summary.localFailure = { code: ['EACCES', 'ENOENT', 'ENOSPC', 'EIO', 'STORE_BUSY'].includes(error.code) ? error.code : 'UNEXPECTED_LOCAL_ERROR' };
    // Never continue after local durability failures or an unclassified infrastructure exception.
    summary.status = 'stopped'; summary.stopReason = 'LOCAL_HARNESS_FAILURE';
  }
  summary.unprocessedTurns = summary.plannedCalls - summary.processedTurns;
  await writeJson(path.join(outDir, 'summary.json'), summary);
  return summary;
}

// Admission replay uses the EXACT Phase 1 function; saved UUIDs/timestamps are supplied only
// to its existing deterministic seam. No alternate reducer and no new provider calls.
export async function replay(outDir) {
  const manifest = JSON.parse(await fs.readFile(path.join(outDir, 'manifest.json')));
  const current = await manifestFor(manifest.scope);
  if (digest(current) !== manifest.scopeHash) throw Error('REPLAY_CODE_OR_SCOPE_CHANGED');
  const result = { turns: 0, mismatches: [], incomplete: [], semanticQuality: 'not-evaluated-by-replay' };
  for (const c of manifest.cases) {
    const dir = path.join(outDir, c.id);
    let files;
    try { files = await fs.readdir(dir); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const f of files.filter(f => /^\d{3}\.before\.json$/.test(f))) if (!files.includes(f.replace('.before', ''))) result.incomplete.push(`${c.id}/${f}`);
    let previous;
    for (const file of files.filter(f => /^\d{3}\.json$/.test(f)).sort()) {
      const saved = JSON.parse(await fs.readFile(path.join(dir, file)));
      const before = JSON.parse(await fs.readFile(path.join(dir, file.replace('.json', '.before.json'))));
      const after = JSON.parse(await fs.readFile(path.join(dir, file.replace('.json', '.after.json'))));
      const check = (condition, phase) => { if (!condition) result.mismatches.push({ scenario: c.id, turn: saved.turn, phase }); };
      check(digest(before) === saved.beforeHash && digest(after) === saved.afterHash, 'file-hashes');
      check(digest(projection(after)) === saved.projectionHash, 'projection-hash');
      if (previous) {
        check(digest(projection(before)) === digest(projection(previous)), 'memory-chain');
        check(digest(before.messages.slice(0, -1)) === digest(previous.messages), 'transcript-chain');
      }
      check(digest(before.messages.at(-1)) === digest(saved.user), 'source');
      const scenario = scopeCases(manifest.scope).find(s => s.id === c.id);
      check(saved.user.text === scenario.turns[saved.turn - 1].user, 'scenario-source');
      if (saved.attempt.request) check(digest(buildClassifierRequest(before, saved.user, LIMITS)) === digest(saved.attempt.request), 'request');
      if (saved.raw !== null) {
        const ids = [...saved.generatedIds];
        const applied = applyClassification(before, saved.user, saved.raw, {
          id: () => { if (!ids.length) throw Error('REPLAY_MISSING_GENERATED_ID'); return ids.shift(); }, now: saved.admissionAt,
        });
        check(!ids.length && digest(projection(applied.state)) === saved.projectionHash, 'admission');
        check(digest(applied.diagnostics) === digest(saved.attempt.diagnostics) && applied.status === saved.attempt.status, 'diagnostics');
      } else check(digest(projection(before)) === saved.projectionHash, 'failed-no-mutation');
      result.turns++; previous = after;
    }
    if (previous) {
      const stored = JSON.parse(await fs.readFile(path.join(outDir, 'sessions', `${previous.id}.json`)));
      const { memoryDiagnostics, ...last } = previous;
      if (digest(last) !== digest(stored)) result.mismatches.push({ scenario: c.id, phase: 'durable-final-session' });
    }
  }
  const summary = JSON.parse(await fs.readFile(path.join(outDir, 'summary.json')));
  if (result.turns !== summary.processedTurns) result.mismatches.push({ phase: 'summary-turn-count' });
  if (summary.status === 'running') result.incomplete.push('summary-running');
  return result;
}

export async function preflight(scope, outDir) {
  const manifest = await manifestFor(scope);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'light-phase1b-preflight-'));
  const rows = [];
  try {
    const runDir = path.join(temporary, 'calibration');
    const run = await runExperiment({ scope, outDir: runDir });
    if (run.status !== 'completed') throw Error('OFFLINE_CALIBRATION_FAILED');
    const validation = await replay(runDir);
    if (validation.mismatches.length || validation.incomplete.length) throw Error('OFFLINE_REPLAY_FAILED');
    for (const s of scopeCases(scope)) for (let turn = 1; turn <= s.turns.length; turn++) {
      const saved = JSON.parse(await fs.readFile(path.join(runDir, s.id, `${String(turn).padStart(3, '0')}.json`)));
      const body = transportBody(saved.attempt.request), reservation = reservationFor(body);
      const inputEstimate = Math.ceil(reservation.requestBytes / 3);
      const outputEstimate = Math.ceil(Buffer.byteLength(saved.raw) / 3);
      rows.push({ scenario: s.id, turn, requestBytes: reservation.requestBytes, inputEstimate, outputEstimate,
        estimatedUsd: usd(inputEstimate, outputEstimate), reservedUpperUsd: reservation.usd });
    }
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  await fs.mkdir(outDir);
  const result = { manifest, scopeHash: digest(manifest), calls: manifest.maxCalls,
    pricing: PRICING, schemaBytes: Buffer.byteLength(JSON.stringify((await import('../../src/engine2-light/contract.mjs')).classifierSchema)),
    method: 'Offline Phase 1 + controlled interpretations; bytes/3 token approximation, no cached-input discount. Not a live forecast guarantee.',
    estimatedUsd: rows.reduce((n, r) => n + r.estimatedUsd, 0),
    expectedRangeUsd: { low: rows.reduce((n, r) => n + r.estimatedUsd, 0) / 2, high: rows.reduce((n, r) => n + r.estimatedUsd, 0) * 3 },
    reservationSumForFixtureRequestsUsd: rows.reduce((n, r) => n + r.reservedUpperUsd, 0),
    configuredWorstCaseUsd: usd(LIMITS.maxRequestBytes + 4096, LIMITS.maxOutputTokens) * manifest.maxCalls,
    rows };
  await writeJson(path.join(outDir, 'preflight.json'), result);
  await writeJson(path.join(outDir, 'approval.NOT-APPROVED.json'), {
    approved: false, model: MODEL, scopeHash: result.scopeHash, maxCalls: manifest.maxCalls, maxUsd: null, runDirectory: null,
  });
  await writeJson(path.join(outDir, 'references.json'), Object.fromEntries(scopeCases(scope).map(s => [s.id, referenceStates(s)])));
  return result;
}
