import fs from 'node:fs/promises';
import path from 'node:path';
import { PilotEngine, liveAdapter } from '../engine2-light-natural-e2e/pilot.mjs';
import { DemoAdapter } from '../engine2-light-phase2b/transport.mjs';
import { preflight, verify, checkApproval, freshJson, digest, fail } from './config.mjs';
import { materials, choose } from './tester.mjs';
import { replay } from './replay.mjs';
import { writeReport } from './report.mjs';

// Only orchestration. No alternate inference, admission, persistence, transport or ledger.
export async function run({ root, mode = 'mock', spec, approval, apiKey, adapter, signal, onProgress = () => {} }) {
  root = path.resolve(root);
  if (!['mock', 'live'].includes(mode)) throw fail('INVALID_MODE');
  if (mode === 'live' && adapter) throw fail('LIVE_OVERRIDE_FORBIDDEN');
  if (mode === 'live' && !spec) throw fail('PREFLIGHT_REQUIRED');
  spec ??= await preflight(root, mode);
  await verify(spec);
  if (spec.manifest.base.manifest.dataRoot !== root || spec.manifest.base.manifest.config.mode !== mode) throw fail('SCOPE_CHANGED');
  if (mode === 'live') { checkApproval(approval, spec); if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED'); }
  if (signal?.aborted) throw fail('RUN_CANCELLED');
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.mkdir(root, { mode: 0o700 }); // Single-use run claim. Never resume or reuse a ledger.
  await freshJson(path.join(root, 'auto-manifest.json'), spec);
  await freshJson(path.join(root, 'manifest.json'), spec.manifest.base); // Unchanged existing replay contract.
  if (mode === 'live') await freshJson(path.join(root, 'approval.json'), approval);
  await fs.mkdir(path.join(root, 'wire'));
  await fs.mkdir(path.join(root, 'tester'));
  const engine = new PilotEngine({ root, config: spec.manifest.base.manifest.config, adapter });
  engine.adapter = adapter ?? (mode === 'live' ? liveAdapter(engine, apiKey) : new DemoAdapter());
  await engine.initialize(); const id = (await engine.create()).session.id;
  await freshJson(path.join(root, 'initial.json'), await engine.store.read(id));
  const material = await materials(), previous = [];
  let stop = { reason: 'LOCAL_RUNNER_ERROR' }, replayResult = null;
  try {
    while (true) {
      if (signal?.aborted) { stop = { reason: 'RUN_CANCELLED' }; break; }
      await verify(spec); // Source or scope edits cannot silently authorize another POST.
      const view = await engine.view(id);
      const unsettled = view.calls.filter(c => ['unknown', 'reserved', 'interrupted'].includes(c.status));
      if (unsettled.length) { stop = { reason: 'UNSETTLED_PREVIOUS_CALL', calls: unsettled.map(c => c.id) }; break; }
      if (!view.evaluationReliability.reliableForE2E) { stop = { reason: 'E2E_UNRELIABLE_STOP', errors: view.evaluationReliability.reasons }; break; }
      // Validate continuity before the next tester message / paid turn.
      try { replayResult = await replay(root); } catch { throw fail('CONTINUITY_FAILED'); }
      if (!replayResult.complete) { stop = { reason: 'CONTINUITY_FAILED' }; break; }
      const reply = view.session.messages.filter(m => m.role === 'assistant').at(-1)?.text ?? '';
      const decision = choose(material, previous, reply, view.problemReadiness.conversationReady);
      if (decision.action === 'stop') { stop = { reason: decision.reason, decision }; break; }
      const index = previous.length + 1, name = String(index).padStart(3, '0');
      const entry = { index, key: `auto-user-${name}`, stateBeforeHash: digest(await engine.store.read(id)), decision };
      await freshJson(path.join(root, 'tester', `${name}.json`), entry);
      if (digest(await engine.store.read(id)) !== entry.stateBeforeHash) throw fail('CONTINUITY_FAILED');
      await engine.submit(id, { key: entry.key, text: decision.text });
      await engine.idle(); previous.push(decision);
      const after = await engine.view(id);
      onProgress({ turn: index, status: after.session.phase2b.turns.at(-1).status,
        testerReason: decision.reason, knownUsd: after.totals.knownUsd, calls: after.totals.calls });
    }
  } catch (e) {
    stop = { reason: ['SCOPE_CHANGED', 'CONTINUITY_FAILED', 'E2E_UNRELIABLE_STOP', 'TURN_LIMIT'].includes(e.code) ? e.code : 'LOCAL_RUNNER_ERROR' };
  } finally {
    await engine.idle();
    try { replayResult = await replay(root); }
    catch { replayResult = { complete: false, error: 'REPLAY_FAILED' }; }
    if (!replayResult.complete && !['UNSETTLED_PREVIOUS_CALL', 'E2E_UNRELIABLE_STOP', 'SCOPE_CHANGED'].includes(stop.reason))
      stop = { reason: 'CONTINUITY_FAILED', prior: stop };
    await freshJson(path.join(root, 'stop.json'), stop);
  }
  return writeReport(engine, id, stop, replayResult);
}
