import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT, MODELS, EXPECTED, readJson, digest } from './config.mjs';
import { frozen } from './fixtures.mjs';
import { prepareSpec, jobsFor, verifyApproval, run, replay } from './harness.mjs';
import { candidateBody, callConfig, reservation, adapterFor, normalizeWire, costFor, CallLedger, paidCall } from './transport.mjs';
import { simulations, summary, scoreReview, CRITERIA } from './evaluation.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
const data=await frozen();
async function temporary(t) {const p=await fs.mkdtemp(path.join(os.tmpdir(),'light-ab-'));t.after(()=>fs.rm(p,{recursive:true,force:true}));return p;}
const usage={input_tokens:100,output_tokens:20,total_tokens:120,input_tokens_details:{cached_tokens:10,cache_write_tokens:30},output_tokens_details:{reasoning_tokens:5}};

test('14 exact historical requests, 7+7 responses; source reconstruction and original admission replay',()=>{
  assert.equal(data.checkpoints.length,14);
  assert.equal(data.checkpoints.filter(c=>c.role==='classifier').length,7);
  assert.equal(data.reference.totals.inputTokens,EXPECTED.inputTokens);
  assert.equal(data.reference.totals.outputTokens,EXPECTED.outputTokens);
  assert.equal(data.reference.totals.reasoningTokens,EXPECTED.reasoningTokens);
  assert.ok(Math.abs(data.reference.totals.usd-EXPECTED.usd)<1e-10);
  for(const c of data.checkpoints) {assert.equal(c.requestHash,digest(c.request));assert.equal(c.baseline.raw,c.baseline.call.raw);
    assert.equal(c.before.messages.at(-1).id,c.message.id);assert.ok(c.before.messages.every(m=>m.seq<=c.message.seq));}
});

test('33 independent jobs, no Astra jobs, main classifiers shared not repeated for B/C/D; five supplements',()=>{
  const jobs=jobsFor(data);assert.equal(jobs.length,33);assert.equal(new Set(jobs.map(j=>j.id)).size,33);
  assert.equal(jobs.filter(j=>j.suite==='paired'&&j.role==='classifier').length,7);
  assert.equal(jobs.filter(j=>j.suite==='paired'&&j.role==='facilitator').length,21);
  assert.equal(jobs.filter(j=>j.suite==='supplement').length,5);
  assert.ok(jobs.every(j=>j.model!=='gpt-6-astra'));
});

test('candidate body differs ONLY by model from original; prompts/schema/IDs/output/effort unchanged',()=>{
  for(const c of data.checkpoints) for(const model of c.role==='classifier'?['gpt-6-luna']:['gpt-6.1-sol','gpt-5.4-mini','gpt-6-luna']) {
    const {model:m,...body}=candidateBody(c,model),{model:a,...original}=c.historicalBody;
    assert.equal(m,model);assert.deepEqual(body,original);assert.equal(body.reasoning.effort,'medium');
    assert.equal(body.max_output_tokens,6000);assert.equal(body.temperature,undefined);assert.equal(body.text.format.strict,true);
  }
});

test('cost simulation uses same measured tokens, Mini no cache-write surcharge and reasoning charged once',()=>{
  assert.equal(costFor(usage,'gpt-6.1-sol').usd,(60*2+10*.1+30*2.5+20*10)/1e6);
  assert.equal(costFor(usage,'gpt-5.4-mini').usd,(90*.75+10*.075+20*4.5)/1e6);
  const rows=simulations(data);assert.ok(Math.abs(rows[0].usd-EXPECTED.usd)<1e-10);
  assert.equal(rows[1].latency,null);assert.equal(rows[1].sessions.length,3);
  assert.equal(rows[1].sessions[1].remainingFrom050ForPlan,.5-rows[1].usd);
  assert.equal(summary([{billed:{...costFor(usage,'gpt-6-luna')},status:'completed',elapsedMs:2},
    {billed:null,status:'unknown',elapsedMs:6}]).latency.medianMs,4);
});

test('Mini transport compatibility retains original usage/model, preserves API status and never hides failure',async()=>{
  const reported={input_tokens:100,output_tokens:20,total_tokens:120,input_tokens_details:{cached_tokens:10},output_tokens_details:{reasoning_tokens:5}};
  const wire={id:'test-response',model:'gpt-5.4-mini-2026-03-17',service_tier:'default',status:'completed',usage:reported,
    output:[{type:'message',content:[{type:'output_text',text:'{"reply":"x","changes":[],"question":null}'}]}]};
  let saved,calls=0;
  const adapter=adapterFor({apiKey:'fixture-secret-not-real',config:callConfig('gpt-5.4-mini',1,1),saveWire:async v=>{saved=v;},
    fetchImpl:async()=>{calls++;return new Response(JSON.stringify({...wire,untrustedExtra:'fixture-secret-not-real'}));}});
  const r=await adapter.generate(candidateBody(data.checkpoints[1],'gpt-5.4-mini'),{signal:new AbortController().signal});
  assert.equal(calls,1);assert.equal(r.error,null);assert.deepEqual(saved.usage,reported);assert.equal(saved.model,wire.model);
  assert.equal(r.usage.input_tokens_details.cache_write_tokens,0);assert.equal(r.model,'gpt-5.4-mini');
  assert.ok(!JSON.stringify(saved).includes('fixture-secret-not-real'));
  const bad=normalizeWire({...wire,model:'gpt-5.4-mini-unapproved-snapshot',status:'incomplete'},'gpt-5.4-mini');
  assert.equal(bad.model,'gpt-5.4-mini-unapproved-snapshot');assert.equal(bad.status,'incomplete');
  assert.equal(normalizeWire(wire,'gpt-6-luna').usage.input_tokens_details.cache_write_tokens,undefined);
});

test('preflight budget is derived from exact requests; approval binds scope/models/paths/limits and rejects old agreement',async()=>{
  const spec=await prepareSpec();assert.equal(spec.manifest.maxCalls,33);
  assert.equal(spec.manifest.maxUsd,Math.ceil(spec.reservationSumUsd*100)/100);
  const approval={approved:true,scopeHash:spec.scopeHash,models:MODELS,maxUsd:spec.manifest.maxUsd,
    maxCalls:33,runDirectory:spec.manifest.runDirectory};
  verifyApproval(approval,spec);
  for(const patch of [{approved:false},{scopeHash:'phase2b'},{maxUsd:3},{maxCalls:34},{models:{}},{runDirectory:'/tmp/elsewhere'}])
    assert.throws(()=>verifyApproval({...approval,...patch},spec));
});

test('reuse real reservation ledger: exact bound, durable one call claim and global budget precede provider',async t=>{
  const root=await temporary(t),store=new FileSessionStore(root),c=data.checkpoints[1],config=callConfig('gpt-6.1-sol',1,33);
  const ledger=new CallLedger(store,config);
  const args={sessionId:'experiment',turnId:'one',role:c.role,request:c.request};
  const claim=await ledger.reserve(args);
  assert.equal(claim.reservationUsd,reservation(candidateBody(c,'gpt-6.1-sol')).usd);
  await assert.rejects(ledger.reserve(args));
  const other=new CallLedger(store,{...config,limits:{...config.limits,totalUsd:.0000001}});
  let called=false;
  await assert.rejects(paidCall({ledger:other,adapter:{generate:async()=>{called=true;}},config:other.config,
    ...args,turnId:'two'}));assert.equal(called,false);
});

test('timeout holds reserve durably, blocks further calls, and late response cannot settle unknown call',async t=>{
  const root=await temporary(t),config=callConfig('gpt-6-luna',1,33);config.limits.timeoutMs=5;
  const ledger=new CallLedger(new FileSessionStore(root),config),c=data.checkpoints[0];let count=0;
  const adapter={generate:async body=>{count++;await new Promise(r=>setTimeout(r,40));return{model:body.model,usage,content:'{"items":[],"tensions":[]}'};}};
  const args={ledger,adapter,config,sessionId:'experiment',turnId:'timeout',role:c.role,request:c.request};
  await assert.rejects(paidCall(args),{code:'TIMEOUT'});await new Promise(r=>setTimeout(r,50));
  assert.equal((await ledger.all())[0].status,'unknown');assert.equal((await ledger.all())[0].raw,null);
  await assert.rejects(paidCall({...args,turnId:'next'}),{code:'UNSETTLED_PREVIOUS_CALL'});assert.equal(count,1);
});

test('full offline 33-job run uses real service/admission/storage; replay succeeds and outputs never feed next checkpoint',async t=>{
  const root=await temporary(t),out=path.join(root,'offline');
  const result=await run({outDirectory:out});assert.equal(result.processed,33);assert.equal(result.status,'completed');
  const replayed=await replay(out);assert.equal(replayed.replayed,33);assert.equal(replayed.complete,true);
  assert.equal(result.actualExperimentSpend.usd,0);assert.equal(result.variants[1].kind,'mock-not-measurement');
  assert.equal(result.variants[1].savingPercent,null);
  for(const c of data.checkpoints.filter(c=>c.role==='classifier')) {
    const before=await readJson(path.join(out,`${c.id}--gpt-6-luna`,'before.json'));assert.deepEqual(before,c.before);
  }
  const reviews=await readJson(path.join(out,'blind-review/review.json'));
  assert.equal(reviews.cards.length,47);
  assert.ok(!/gpt-6|gpt-5\.4|Astra/.test(JSON.stringify(reviews.cards)));
  for(const card of reviews.cards) {assert.equal(card.manual.reviewer,null);assert.equal(scoreReview(card.manual).status,'unreviewed');}
  await assert.rejects(run({outDirectory:out}),{code:'EEXIST'});
  const job=jobsFor(data)[0],file=path.join(out,job.id,'after.json'),after=await readJson(file);
  after.records[0].text+=' tampered';await fs.writeFile(file,JSON.stringify(after));
  await assert.rejects(replay(out));
});

test('whole experiment stops on first transport error; missing API approval cannot create a live run',async t=>{
  const root=await temporary(t),out=path.join(root,'failure');let calls=0;
  const result=await run({outDirectory:out,providerFactory:()=>({generate:async()=>{calls++;throw Error('secret failure');}})});
  assert.equal(calls,1);assert.equal(result.status,'stopped');assert.equal(result.processed,1);
  assert.equal(result.actualExperimentSpend.calls,1);assert.equal(result.actualExperimentSpend.unknownCostCalls,1);
  const replayed=await replay(out);assert.equal(replayed.replayed,1);assert.equal(replayed.incomplete.length,32);
  const live=path.join(root,'live');await assert.rejects(run({mode:'live',outDirectory:live,approval:{approved:false}}));
  await assert.rejects(fs.stat(live),{code:'ENOENT'});
});

test('rubric weights sum to 100; critical errors cannot be hidden by a high average',()=>{
  for(const weights of Object.values(CRITERIA))assert.equal(Object.values(weights).reduce((a,b)=>a+b,0),100);
  const scores=Object.fromEntries(Object.keys(CRITERIA.facilitator).map(k=>[k,5]));
  assert.equal(scoreReview({reviewer:'human-fixture',reviewedAt:'offline-fixture',role:'facilitator',scores,criticalErrors:['wrong budget']}).status,'critical-failure');
});
