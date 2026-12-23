import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ROOT, REPO, HUMAN_DATA, HUMAN_PREPARED, configuration, preflight, digest, freshJson } from './config.mjs';
import { humanBrowserApproval } from './browser.mjs';
import { FACILITATOR_VERSION_V3, facilitatorInstructionsV3 } from '../engine2-light-phase2b/facilitator.mjs';
import { facilitatorSchemaV3, perspectiveSchema } from '../engine2-light-phase2b/perspectives.mjs';
import { questionSchemaV3, composeAssistantText } from '../engine2-light-phase2b/problems.mjs';
import { sha256 } from './audit.mjs';

// Static/authorization preparation only; never instantiate an engine, provider or server.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_DURING_PREFLIGHT'); };
const absent = file => assert.rejects(fs.lstat(file), { code: 'ENOENT' });
const source = file => fs.readFile(path.join(REPO, file), 'utf8');
async function main() {
  const envKeyPresent = Boolean(process.env.OPENAI_API_KEY?.trim());
  assert.equal(envKeyPresent, true, 'OPENAI_API_KEY_NOT_LOADED');
  await absent(HUMAN_DATA);
  await absent(HUMAN_PREPARED);
  const spec = await preflight(), config = configuration(), runtime = spec.manifest.runtime;
  assert.equal(FACILITATOR_VERSION_V3, 'engine2-light-facilitator-prompt-3-matrix-1');
  assert.equal(runtime.manifest.facilitatorVersion, FACILITATOR_VERSION_V3);
  assert.equal(runtime.manifest.facilitatorPromptHash, digest(facilitatorInstructionsV3));
  assert(facilitatorInstructionsV3.includes('Nie powtarzaj pytania w reply'));
  assert(facilitatorInstructionsV3.includes('question.text jako dokładny, niepusty tekst'));
  assert(facilitatorInstructionsV3.includes('Nie oceniaj gotowości do Action Planu ani raportu'));
  assert.equal(facilitatorSchemaV3.properties.question, questionSchemaV3);
  assert.deepEqual(questionSchemaV3.anyOf[0].required, ['text', 'purpose', 'expectedImpact']);
  assert.equal(questionSchemaV3.anyOf[0].properties.text.minLength, 1);
  assert.equal(questionSchemaV3.anyOf[1].type, 'null');
  assert(perspectiveSchema.properties.alternative.anyOf[0].properties.userDirectionQuote);
  assert(!Object.hasOwn(runtime.manifest, 'readinessContract'));
  for (const schema of facilitatorSchemaV3.properties.changes.items.anyOf) assert(!schema.properties.readiness);
  // Pure text composition checks; no synthetic conversation or provider is executed.
  assert.equal(composeAssistantText('Reakcja.', { text: 'Dokładny tekst.' }), 'Reakcja.\n\nDokładny tekst.');
  assert.equal(composeAssistantText('Reakcja.\n\nDokładny tekst.', { text: 'Dokładny tekst.' }), 'Reakcja.\n\nDokładny tekst.');
  assert.equal(composeAssistantText('Reakcja.', null), 'Reakcja.');
  assert.deepEqual(config.models, { classifier: 'gpt-6-luna', facilitator: 'gpt-5.4-mini' });
  assert.equal(config.maxTurns, 12);
  assert.deepEqual(config.limits, { totalUsd: 1.08, sessionUsd: 1.08, classifierUsd: 0.14, facilitatorUsd: 0.94,
    totalCalls: 24, sessionCalls: 24, maxOutputTokens: 6000, maxRequestBytes: 64000,
    maxResponseBytes: 250000, timeoutMs: 180000, messageBytes: 16000 });
  assert(Math.abs(runtime.reservationSumUsd - 1.075008) < 1e-12);
  assert(runtime.reservationSumUsd <= config.limits.totalUsd);
  assert(runtime.manifest.bounds.classifier.totalUsd <= config.limits.classifierUsd);
  assert(runtime.manifest.bounds.facilitator.totalUsd <= config.limits.facilitatorUsd);

  const engine = await source('experiments/engine2-light-phase2b/engine.mjs');
  const pipeline = engine.slice(engine.indexOf('  async process('), engine.indexOf('  async commitFacilitator('));
  assert.deepEqual([...pipeline.matchAll(/generate\('(classifier|facilitator)'/g)].map(m => m[1]), ['classifier', 'facilitator']);
  assert(pipeline.indexOf('service.analyzeMessage') < pipeline.indexOf('buildFacilitatorRequest'));
  assert(pipeline.includes("turn.kind !== 'perspective_choice'"));
  assert(!/assessReadiness|pendingReadiness|readinessStatus/.test(engine));
  assert(engine.includes('const assistantText = admission.assistantText ?? admission.reply'));
  assert(engine.includes("role: 'assistant', text: assistantText"));
  const admission = await source('experiments/engine2-light-phase2b/problems.mjs');
  assert(admission.includes('nonempty(value.question.text)'));
  assert(admission.includes('result.assistantText = result.reply ? composeAssistantText'));
  const facilitator = await source('experiments/engine2-light-phase2b/facilitator.mjs');
  assert(facilitator.includes('history: state.messages') && facilitator.includes('activeMatrix: matrix(state)'));
  const classifier = await source('src/engine2-light/classifier.mjs');
  assert(classifier.includes('session.messages') && classifier.includes('session.records'));
  const transport = await source('experiments/engine2-light-phase2b/transport.mjs');
  assert(!transport.includes('READINESS_VERSION'));
  assert(transport.includes('c.turnId === turnId && c.role === role'));
  assert(transport.includes('sum(byRole) + reservationUsd > limits[`${role}Usd`]'));
  const browser = await fs.readFile(path.join(ROOT, 'browser.mjs'), 'utf8');
  const activeAdapter = browser.split('export class HumanBrowserSession')[1].split('export async function humanBrowserPreflight')[0];
  assert(activeAdapter.includes('requiredChoice: null') && activeAdapter.includes('unsettledCallBlocks'));
  assert(!/conversationReady|question|ready/.test(activeAdapter));
  assert(browser.includes('assistant: source.messages.find(m => m.id === original.assistantMessageId)?.text'));
  assert(browser.includes('apiKey: process.env.OPENAI_API_KEY'));
  assert(browser.includes('assert.deepEqual(approval, humanBrowserApproval(spec, true))'));
  const report = await fs.readFile(path.join(ROOT, 'report.mjs'), 'utf8');
  assert(!/independentReadiness|readiness\(/.test(report));
  const app = await fs.readFile(path.join(ROOT, 'public/app.js'), 'utf8');
  assert(app.includes("node('div', message.text)"));
  assert(!/question\.text|problemReadiness|conversationReady|ready-note/.test(app));
  assert(app.includes('JSON.stringify(await api(`/api/sessions/${sessionId}/diagnostics`)'));
  const run = await fs.readFile(path.join(ROOT, 'run-live.sh'), 'utf8');
  assert(run.includes('--env-file="$project_dir/.env.local"') && run.includes('--port 5191'));
  assert(!/set -x|echo.*OPENAI_API_KEY/.test(run));
  assert(app.includes('view.counters.userTurns') && app.includes('view.counters.controlEvents') && app.includes('view.counters.llmCalls'));
  const ui = ['style.css'];
  for (const file of ui) assert.equal(await fs.readFile(path.join(ROOT, 'public', file), 'utf8'),
    await source(`experiments/engine2-light-phase2b/public/${file}`));
  const html = await fs.readFile(path.join(ROOT, 'public/index.html'), 'utf8');
  assert(!/Wysyłaj historyczne|ready-note|action-plan|conversation-status/.test(html));

  const allowed = [path.relative(REPO, ROOT) + '/', 'experiments/engine2-light-phase2b/',
    'experiments/engine2-light-model-ab/', 'src/engine2-light/'];
  const modules = [...new Set(spec.manifest.dependencyEdges.flatMap(e => [e.from, e.resolved]))];
  assert(modules.every(file => allowed.some(prefix => file.startsWith(prefix))));
  assert(modules.every(file => !/\/data\/|\/prepared|\/fixtures\/|replay|readiness\.mjs|\.test\./.test(file)));
  for (const [file, expected] of Object.entries(spec.manifest.sourceSha256)) {
    assert.equal(sha256(await fs.readFile(path.join(REPO, file))), expected, file);
  }
  assert.equal(spec.scopeHash, digest(spec.manifest));
  const approval = humanBrowserApproval(spec);
  assert.deepEqual(approval, { version: 'human-chat-browser-approval-1', approved: false,
    scopeHash: spec.scopeHash, maxUsd: 1.08, maxCalls: 24, maxTurns: 12, dataRoot: HUMAN_DATA });
  const audit = { scopeHash: spec.scopeHash, approved: false, status: 'passed_static_preflight',
    entryPoint: path.join(ROOT, 'browser.mjs'), dataRoot: HUMAN_DATA,
    sourceSha256: spec.manifest.sourceSha256, dependencyEdges: spec.manifest.dependencyEdges,
    runtimeModules: modules.sort(),
    checks: { matrixPromptCurrent: true, questionTextRequired: true, canonicalAssistantTextStored: true,
      uiUsesCanonicalText: true, rawContractAndDisplayedTextExported: true, questionNullPreserved: true,
      exactDuplicateQuestionNotAppended: true, normalTurnCalls: 2, perspectiveControlCalls: 1,
      noActiveReadinessV3: true, noReportOrActionPlanGenerator: true,
      historyAndAcceptedMatrixPassedToModels: true, perspectiveAndUserDirectionQuotePreserved: true,
      envFileKeyPresent: envKeyPresent, envFile: '.env.local', envLoader: 'node --env-file',
      noPriorLiveRuntimeImports: true, exclusiveNewDataRoot: true, previousQuestionBlockerResolved: true },
    limits: config.limits, bounds: runtime.manifest.bounds, reservationSumUsd: runtime.reservationSumUsd,
    reservationMarginUsd: config.limits.totalUsd - runtime.reservationSumUsd,
    operationCoverage: { normal: ['classifier', 'facilitator'], continue: ['facilitator'], explore: ['facilitator'],
      start: [], getOrReload: [], diagnostics: [], export: [], finish: [], duplicateAcknowledgement: [] },
    turnAccounting: 'Only new user messages consume maxTurns: n<=12. Controls count separately; normal message 2 calls, control 1 call, 2n+c<=24. The 1.075008 USD baseline covers 12 messages and 0 controls; controls remain subject to unchanged call, role and total budgets.',
    diagnostics: ['matrix records and changes with original user references', 'classifier and problem/perspective admissions',
      'raw requests/responses and provider usage', 'canonical assistant messages and question contract',
      'perspective offers, decisions and userDirectionQuote', 'per-call costs, reservations and latency',
      'per-turn snapshots and final summary/transcript/export/stop'],
    limitations: ['Static/source and authorization checks only; no DOM, provider or conversation execution.',
      'Provider billing is recorded from actual usage with the fixed pricing registry bound into this scope.',
      'Observation/export failures remain explicit. Browser lifecycle is authoritative for final exportSaved.',
      'Exact text deduplication does not infer semantic equivalence between differently worded questions.'],
    serverStarted: false, modelCalls: 0, browserPilotExecuted: false, replayExecuted: false,
    automaticConversationsExecuted: false, blockers: [] };
  await fs.mkdir(HUMAN_PREPARED, { mode: 0o700 });
  await freshJson(path.join(HUMAN_PREPARED, 'preflight.json'), spec);
  await freshJson(path.join(HUMAN_PREPARED, 'dependency-audit.json'), audit);
  await freshJson(path.join(HUMAN_PREPARED, 'approval.NOT-APPROVED.json'), approval);
  assert.deepEqual(await preflight(), spec);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(HUMAN_PREPARED, 'approval.NOT-APPROVED.json'), 'utf8')), approval);
  await absent(HUMAN_DATA);
  await absent(path.join(HUMAN_PREPARED, 'approval.APPROVED.json'));
  console.log(JSON.stringify({ status: audit.status, scopeHash: spec.scopeHash,
    modules: modules.length, sourceHashes: Object.keys(spec.manifest.sourceSha256).length,
    reservationSumUsd: runtime.reservationSumUsd, approvalPath: path.join(HUMAN_PREPARED, 'approval.NOT-APPROVED.json'),
    approved: false, envFileKeyPresent: envKeyPresent, blockers: [] }, null, 2));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error.code ?? error.message); process.exitCode = 1; });
}
