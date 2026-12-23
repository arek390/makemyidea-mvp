import { knownHistoricalReplay } from './replay-compatibility.mjs';
import { admitPerspective, applyPerspectiveChoice } from '../engine2-light-phase2b/perspectives.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { readJson, preflight } from './config.mjs';
import { replayClassifier, replayProblems, projection } from '../engine2-light-model-ab/admission.mjs';
import { normalizeWire, costFor } from '../engine2-light-model-ab/transport.mjs';
import { bodyFor } from '../engine2-light-phase2b/transport.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { buildFacilitatorRequest } from '../engine2-light-phase2b/facilitator.mjs';
import { memoryDiagnostics } from '../../src/engine2-light/memory.mjs';
export async function replay(root) {
  const manifest = await readJson(path.join(root, 'manifest.json'));
  if (!knownHistoricalReplay(manifest)) assert.deepEqual(manifest, await preflight(root, manifest.manifest.config.mode, manifest.manifest.config.facilitatorContract ?? 'v2'), 'Scope changed');
  const config = manifest.manifest.config;
  const files = (await fs.readdir(path.join(root,'sessions'))).filter(f=>f.endsWith('.json'));
  assert.equal(files.length,1);
  const state = await readJson(path.join(root,'sessions',files[0]));
  const ledgerFiles = (await fs.readdir(path.join(root,'control')).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(f=>f.endsWith('.json'));
  const calls = ledgerFiles.length ? (await readJson(path.join(root,'control',ledgerFiles[0]))).calls : [];
  let previous = null, replayed = 0; const incomplete = [];
  for (const turn of state.phase2b.turns) {
    const dir = path.join(root,'turns',turn.id);
    const read = f => readJson(path.join(dir,f)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    const before=await read('before.json'), classified=await read('classified.json'), after=await read('after.json');
    if(!before || !classified || !after){incomplete.push(turn.id);continue;}
    const control = turn.kind === 'perspective_choice';
    if(previous){assert.deepEqual(projection(before),projection(previous));assert.deepEqual(before.phase2b.problems,previous.phase2b.problems);
      assert.deepEqual(control ? before.messages : before.messages.slice(0,-1),previous.messages);
      if (before.phase2b.perspectives) {
        const expected = structuredClone(previous);
        if (control) assert.deepEqual(applyPerspectiveChoice(expected, turn, turn.decision.at), turn.decision);
        assert.deepEqual(before.phase2b.perspectives, expected.phase2b.perspectives);
      }
    }
    else {assert.equal(before.messages.length,1);assert.equal(before.records.length,0);assert.equal(before.phase2b.problems.items.length,0);}
    const message=control ? before.messages.find(m=>m.id===turn.messageId) : before.messages.at(-1);assert.equal(message.id,turn.messageId);assert.equal(message.role,'user');
    const attempt=control ? {status:'skipped_control',diagnostics:null} : classified.classifications[message.id];
    if(control) { assert.equal(calls.filter(c=>c.turnId===turn.id&&c.role==='classifier').length,0); assert.deepEqual(classified, before); }
    else if(attempt.request)assert.deepEqual(attempt.request,buildClassifierRequest(before,message,{maxContextBytes:config.limits.maxRequestBytes}));
    else assert.throws(()=>buildClassifierRequest(before,message,{maxContextBytes:config.limits.maxRequestBytes}),{code:'CONTEXT_LIMIT'});
    const cc=calls.find(c=>c.turnId===turn.id&&c.role==='classifier');
    if(attempt.raw){assert.ok(cc);assert.equal(cc.raw,attempt.raw);assert.deepEqual(cc.request,attempt.request);}
    if(attempt.raw)replayClassifier(structuredClone(before),message,attempt.raw,classified,attempt.diagnostics,attempt.status);
    else assert.deepEqual(projection(before),projection(classified));
    assert.deepEqual(projection(after),projection(classified));
    const receipt=after.phase2b.problems.admissions[turn.id];
    if(receipt){replayProblems(classified,turn.id,message.id,receipt.raw,receipt,after.phase2b.problems);
      const fc=calls.find(c=>c.turnId===turn.id&&c.role==='facilitator');assert.equal(fc.raw,receipt.raw);
      assert.deepEqual(fc.request,buildFacilitatorRequest({...classified,memoryDiagnostics:memoryDiagnostics(classified)},message,attempt,control ? turn.decision : null));
      assert.deepEqual(after.messages.slice(0,before.messages.length),before.messages);
      assert.equal(after.messages.length,before.messages.length+(receipt.reply?1:0));
      if(receipt.reply){assert.equal(after.messages.at(-1).role,'assistant');assert.equal(after.messages.at(-1).text,receipt.reply);}
    }else{assert.deepEqual(after.phase2b.problems,classified.phase2b.problems);assert.deepEqual(after.messages,before.messages);}
    if (before.phase2b.perspectives) {
      const projected = structuredClone(classified), expected = after.phase2b.perspectives.admissions[turn.id];
      if (receipt) {
        assert.ok(expected);
        const ids = [...expected.createdIds, ...(expected.offeredId ? [expected.offeredId] : [])];
        let value; try { value = JSON.parse(receipt.raw).perspective; } catch {}
        const got = admitPerspective(projected, turn, value, receipt.raw, { at: expected.at, id: () => {
          assert.ok(ids.length, 'Replay cannot invent perspective IDs'); return ids.shift();
        } });
        assert.equal(ids.length, 0); assert.deepEqual(got, expected);
      }
      assert.deepEqual(projected.phase2b.perspectives, after.phase2b.perspectives);
    }
    previous=after;replayed++;
  }
  if(previous && !incomplete.length)assert.deepEqual(previous,state);
  for(const c of calls){
    assert.deepEqual(c.body,bodyFor(c.request,c.role,config));
    if(config.mode==='live' && c.billed){
      const wire=await readJson(path.join(root,'wire',`${c.id}.json`)), normalized=normalizeWire(wire,c.configuredModel);
      assert.deepEqual(c.usage,normalized.usage);assert.deepEqual(c.billed,costFor(c.usage,c.configuredModel));
      assert.equal(normalized.model,c.configuredModel);
      assert.equal(c.raw,wire.output.filter(o=>o.type==='message').flatMap(o=>o.content??[]).filter(o=>o.type==='output_text').map(o=>o.text).join(''));
    }
  }
  assert.equal(new Set(calls.map(c=>`${c.turnId}:${c.role}`)).size,calls.length);
  const unsettled=calls.filter(c=>['unknown','reserved','interrupted'].includes(c.status)).map(c=>c.id);
  return { replayed, turns:state.phase2b.turns.length, calls:calls.length, incomplete, unsettled,
    complete:incomplete.length===0&&unsettled.length===0,
    note:'Offline technical replay only; rejected admission is preserved, not repaired; semantic quality remains unreviewed.' };
}
