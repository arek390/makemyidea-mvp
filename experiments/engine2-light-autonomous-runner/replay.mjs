import { knownHistoricalReplay } from '../engine2-light-natural-e2e/replay-compatibility.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { replay as replayPilot } from '../engine2-light-natural-e2e/replay.mjs';
import { readiness } from '../engine2-light-phase2b/problems.mjs';
import { verify, readJson, digest } from './config.mjs';
import { choose, materials } from './tester.mjs';

export async function replay(root) {
  const saved = await readJson(path.join(root, 'auto-manifest.json'));
  const spec = knownHistoricalReplay(saved) ? saved : await verify(saved);
  assert.equal(path.resolve(root), spec.manifest.base.manifest.dataRoot);
  assert.deepEqual(await readJson(path.join(root, 'manifest.json')), spec.manifest.base);
  const technical = await replayPilot(root), material = await materials();
  const initial = await readJson(path.join(root, 'initial.json'));
  assert.equal(initial.messages.length, 0); assert.equal(initial.phase2b.turns.length, 0);
  const final = await readJson(path.join(root, 'sessions', `${initial.id}.json`));
  const files = (await fs.readdir(path.join(root, 'tester'))).sort();
  assert.ok(files.every(f => /^\d{3}\.json$/.test(f)));
  const decisions = []; let previous = initial;
  for (const [index, file] of files.entries()) {
    assert.equal(file, `${String(index + 1).padStart(3, '0')}.json`);
    const entry = await readJson(path.join(root, 'tester', file));
    assert.equal(entry.index, index + 1);
    assert.equal(entry.stateBeforeHash, digest(previous));
    assert.equal(entry.key, `auto-user-${String(index + 1).padStart(3, '0')}`);
    const reply = previous.messages.filter(m => m.role === 'assistant').at(-1)?.text ?? '';
    assert.deepEqual(entry.decision, choose(material, decisions, reply, readiness(previous.phase2b.problems).conversationReady));
    assert.equal(entry.decision.action, 'send');
    const turn = final.phase2b.turns[index];
    if (!turn) return { ...technical, complete: false, testerIncomplete: entry.index, testerVerified: decisions.length };
    assert.equal(turn.key, entry.key); assert.equal(turn.text, entry.decision.text);
    const user = final.messages.find(m => m.id === turn.messageId);
    assert.equal(user?.text, entry.decision.text);
    decisions.push(entry.decision);
    try { previous = await readJson(path.join(root, 'turns', turn.id, 'after.json')); }
    catch (e) { if (e.code === 'ENOENT') return { ...technical, complete: false, testerIncomplete: entry.index }; throw e; }
  }
  assert.equal(decisions.length, final.phase2b.turns.length);
  if (!decisions.length) assert.deepEqual(initial, final);
  return { ...technical, testerVerified: decisions.length };
}
