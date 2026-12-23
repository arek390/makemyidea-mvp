import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { buildFacilitatorRequest } from '../engine2-light-phase2b/facilitator.mjs';
import { memoryDiagnostics } from '../../src/engine2-light/memory.mjs';
import { admitProblems } from '../engine2-light-phase2b/problems.mjs';
import { ROOT, REPO, MODELS, VARIANTS, DOCS, LIMITS, freshJson, readJson, digest, fail } from './config.mjs';
import { frozen } from './fixtures.mjs';
import { replayClassifier, replayProblems, diagnostics } from './admission.mjs';
import { candidateBody, reservation, callConfig, CallLedger, paidCall, adapterFor, costFor, normalizeWire } from './transport.mjs';
import { summary, simulations, measuredVariants, blindPack, CRITERIA, EXPECTATIONS } from './evaluation.mjs';

export function jobsFor(data) {
  return [...data.checkpoints,...data.supplements].flatMap(c => (c.role === 'classifier'
    ? ['gpt-6-luna'] : ['gpt-6.1-sol','gpt-5.4-mini','gpt-6-luna']).map(model=>({
      id:`${c.id}--${model}`,checkpointId:c.id,model,role:c.role,suite:c.suite,
    })));
}
export async function prepareSpec(runDirectory = path.join(ROOT,'runs/paired-first-live')) {
  const data=await frozen(), jobs=jobsFor(data), cases=[...data.checkpoints,...data.supplements], sources={};
  const files=['config.mjs','fixtures.mjs','admission.mjs','transport.mjs','evaluation.mjs','harness.mjs','cli.mjs',
    '../engine2-light-phase2b/config.mjs','../engine2-light-phase2b/facilitator.mjs','../engine2-light-phase2b/problems.mjs','../engine2-light-phase2b/transport.mjs',
    '../../src/engine2-light/contract.mjs','../../src/engine2-light/classifier.mjs','../../src/engine2-light/memory.mjs','../../src/engine2-light/service.mjs','../../src/engine2-light/store.mjs'];
  for(const f of files) sources[f]=digest(await fs.readFile(path.join(ROOT,f),'utf8'));
  const rows=jobs.map(job=>{const c=cases.find(c=>c.id===job.checkpointId), body=candidateBody(c,job.model);
    return {...job,requestHash:digest(c.request),bodyHash:digest(body),...reservation(body),outDirectory:path.join(path.resolve(runDirectory),job.id)};});
  const reservationSumUsd=rows.reduce((s,r)=>s+r.usd,0), maxUsd=Math.ceil(reservationSumUsd*100)/100;
  const manifest={version:'engine2-light-model-ab-1',models:MODELS,variants:VARIANTS,docs:DOCS,limits:LIMITS,
    checkpointHash:digest(data),sources,sourceHashes:data.sources,runDirectory:path.resolve(runDirectory),
    maxUsd,maxCalls:jobs.length,rows,criteria:CRITERIA,expectations:EXPECTATIONS,
    policies:{replications:1,order:'checkpoint-major; Sol, Mini, Luna; supplements last',classifierReuse:'7 Luna results shared by B/C/D, counted once',
      baseline:'historical only; no new Astra calls',retry:false,fallback:false,stopOnTransportFailure:true,
      recovery:'offline replay only; live directories cannot be reused',budget:'sum of per-call byte+4096 and max-output bounds, rounded up to cent'}};
  return {manifest,scopeHash:digest(manifest),reservationSumUsd,simulations:simulations(data),
    baseline: {reference:data.reference,roles:Object.fromEntries(['classifier','facilitator'].map(role=>[role,summary(data.checkpoints.filter(c=>c.role===role).map(c=>c.baseline.call))]))}};
}
export function verifyApproval(approval,spec) {
  if(approval?.approved!==true || approval.scopeHash!==spec.scopeHash || approval.maxUsd!==spec.manifest.maxUsd
    || approval.maxCalls!==spec.manifest.maxCalls || approval.runDirectory!==spec.manifest.runDirectory
    || digest(approval.models)!==digest(spec.manifest.models)) throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
}
export async function preflight() {
  const prepared=await prepareSpec(), dir=path.join(ROOT,'prepared');
  await fs.mkdir(dir); // exclusive: never replace preflight or approval
  await freshJson(path.join(dir,'preflight.json'),prepared);
  await freshJson(path.join(dir,'approval.NOT-APPROVED.json'),{approved:false,scopeHash:prepared.scopeHash,
    maxUsd:prepared.manifest.maxUsd,maxCalls:prepared.manifest.maxCalls,models:prepared.manifest.models,runDirectory:prepared.manifest.runDirectory});
  await blindPack(path.join(dir,'baseline-review'),await frozen(),[]);
  return prepared;
}
const allCases = data=>[...data.checkpoints,...data.supplements];
export async function run({mode='offline',outDirectory,approval,apiKey,fetchImpl,providerFactory}) {
  if(!['offline','live'].includes(mode)) throw fail('INVALID_MODE');
  if(mode==='live' && (providerFactory || fetchImpl)) throw fail('LIVE_PROVIDER_OVERRIDE_FORBIDDEN');
  const out=path.resolve(outDirectory), data=await frozen(), spec=await prepareSpec(mode==='live'?out:undefined);
  if(mode==='live') {verifyApproval(approval,spec); if(!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');}
  // mkdir without recursive: out parent may be created, but run itself must never exist.
  await fs.mkdir(path.dirname(out),{recursive:true}); await fs.mkdir(out,{mode:0o700});
  await freshJson(path.join(out,'manifest.json'),{...spec,mode,approval:approval??null});
  const ledgerStore=new FileSessionStore(path.join(out,'control')), rows=[];
  let stopped=null;
  for(const job of jobsFor(data)) {
    const c=allCases(data).find(c=>c.id===job.checkpointId), dir=path.join(out,job.id);
    await fs.mkdir(dir); await freshJson(path.join(dir,'before.json'),c.before);
    const config=callConfig(job.model,spec.manifest.maxUsd,spec.manifest.maxCalls,mode==='live'?'live':'mock');
    const ledger=new CallLedger(ledgerStore,config), store=new FileSessionStore(path.join(dir,'sessions'));
    await store.transact(c.before.id,old=>{if(old)throw fail('STATE_ALREADY_EXISTS');return{state:structuredClone(c.before),value:null};});
    let wire=null;
    const adapter=mode==='live' ? adapterFor({apiKey,config,saveWire:async v=>{wire=v;await freshJson(path.join(dir,'wire.json'),v);}})
      : providerFactory ? providerFactory(c,job) : {generate:async body=>({model:body.model,content:c.baseline?.raw ?? '{"items":[],"tensions":[]}'})};
    let raw=null, admission=null, error=null;
    const execute=async(request,signal)=>{
      assert.deepEqual(request,c.request,'Frozen input changed');
      const candidate=candidateBody(c,job.model), {model:ignored,...withoutModel}=candidate;
      if(c.historicalBody) {const {model:ignored2,...original}=c.historicalBody;assert.deepEqual(withoutModel,original);}
      return paidCall({ledger,adapter,config,sessionId:'model-ab-one-experiment',turnId:job.id,role:c.role,request,signal});
    };
    try {
      if(c.role==='classifier') {
        const service=new LightMemoryService({store,provider:{generate:(request,{signal})=>execute(request,signal)},
          limits:{timeoutMs:LIMITS.timeoutMs+5000,maxContextBytes:LIMITS.maxRequestBytes,maxResponseBytes:LIMITS.maxResponseBytes}});
        const attempt=await service.analyzeMessage({sessionId:c.before.id,ownerId:c.before.ownerId,messageId:c.message.id});
        raw=attempt.raw; admission={status:attempt.status,diagnostics:attempt.diagnostics};
      } else {
        const regenerated=buildFacilitatorRequest({...c.before,memoryDiagnostics:memoryDiagnostics(c.before)},c.message,c.before.classifications[c.message.id]);
        const response=await execute(regenerated); raw=response.content;
        admission=await store.transact(c.before.id,state=>({value:admitProblems(state,c.turnId,c.message.id,raw),state}));
      }
    } catch(e) { error=/^[A-Z_]+$/.test(e.code??'')?e.code:'LOCAL_OR_PROVIDER_FAILURE'; }
    let call=(await ledger.all()).find(x=>x.turnId===job.id);
    if(wire && call) {
      await ledger.update(call.id,{reportedUsage:wire.usage??null,actualModel:wire.model??null,
        accountingAdaptation:job.model==='gpt-5.4-mini'?'documented alias + absent cache-write count as zero; original wire retained':null});
      call=(await ledger.all()).find(x=>x.turnId===job.id);
    }
    const after=await store.read(c.before.id);
    const row={...job,raw,admission,call:call??null,error,beforeHash:digest(c.before),afterHash:digest(after),requestHash:c.requestHash,
      actualModel:call?.actualModel??null,diagnostics:diagnostics(after)};
    await freshJson(path.join(dir,'after.json'),after); await freshJson(path.join(dir,'result.json'),row); rows.push(row);
    if(error || !call || call.status!=='completed') {stopped=error??call?.error??'MISSING_CALL';break;}
  }
  const calls=await new CallLedger(ledgerStore,callConfig('gpt-6-luna',spec.manifest.maxUsd,spec.manifest.maxCalls)).all();
  const result={mode,costBasis:mode==='live'?'reported usage at frozen prices; not invoice':'mock zero cost, not live measurement',status:stopped?'stopped':'completed',stopReason:stopped,processed:rows.length,planned:spec.manifest.maxCalls,
    actualExperimentSpend:summary(calls),pairedSpend:summary(rows.filter(r=>r.suite==='paired'&&r.call).map(r=>r.call)),
    supplementSpend:summary(rows.filter(r=>r.suite==='supplement'&&r.call).map(r=>r.call)),variants:measuredVariants(data,rows,mode),
    semanticVerdict:'UNREVIEWED: manual scoring required; no automatic quality ranking'};
  await freshJson(path.join(out,'summary.json'),result);
  await blindPack(path.join(out,'blind-review'),data,await Promise.all(rows.map(async r=>({...r,after:await readJson(path.join(out,r.id,'after.json'))})))) ;
  return result;
}

export async function replay(outDirectory) {
  const out=path.resolve(outDirectory), saved=await readJson(path.join(out,'manifest.json'));
  const spec=await prepareSpec(saved.manifest.runDirectory); assert.equal(saved.scopeHash,spec.scopeHash,'Code/fixture/scope changed');
  assert.equal(digest(saved.manifest),saved.scopeHash);
  const data=await frozen(), ledger=new CallLedger(new FileSessionStore(path.join(out,'control')),callConfig('gpt-6-luna',spec.manifest.maxUsd,spec.manifest.maxCalls));
  const calls=await ledger.all(); let replayed=0; const incomplete=[];
  for(const job of jobsFor(data)) {
    const c=allCases(data).find(c=>c.id===job.checkpointId), dir=path.join(out,job.id);
    let row;try{row=await readJson(path.join(dir,'result.json'));}catch(e){if(e.code==='ENOENT'){incomplete.push(job.id);continue;}throw e;}
    const before=await readJson(path.join(dir,'before.json')),after=await readJson(path.join(dir,'after.json'));
    assert.equal(digest(before),digest(c.before));assert.equal(row.beforeHash,digest(before));assert.equal(row.afterHash,digest(after));
    assert.deepEqual(after.messages,before.messages,'Paired checkpoints must never grow candidate chat history');
    if(row.call) {
      assert.deepEqual(row.call,calls.find(x=>x.turnId===job.id));assert.deepEqual(row.call.request,c.request);
      assert.deepEqual(row.call.body,candidateBody(c,job.model));assert.equal(row.call.raw,row.raw??row.call.raw);
      if(saved.mode==='live' && row.call.billed) assert.deepEqual(costFor(row.call.usage,job.model),row.call.billed);
      if(row.call.reportedUsage) {
        const wire=await readJson(path.join(dir,'wire.json'));
        assert.equal(row.call.actualModel,wire.model);assert.deepEqual(row.call.reportedUsage,wire.usage);
        assert.deepEqual(row.call.usage,normalizeWire(wire,job.model).usage);
        assert.equal(row.call.raw,wire.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).filter(x=>x.type==='output_text').map(x=>x.text).join(''));
      }
    }
    if(row.raw!==null) {
      if(c.role==='classifier') replayClassifier(before,c.message,row.raw,after,row.admission.diagnostics,row.admission.status);
      else replayProblems(before,c.turnId,c.message.id,row.raw,row.admission,after.phase2b.problems);
    }
    assert.deepEqual(await readJson(path.join(dir,'sessions',`${before.id}.json`)),after);
    assert.deepEqual(diagnostics(after),row.diagnostics);replayed++;
  }
  const summaryFile=await readJson(path.join(out,'summary.json')).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(summaryFile) {assert.equal(summaryFile.processed,replayed);assert.deepEqual(summaryFile.actualExperimentSpend,summary(calls));}
  const unsettled=calls.filter(c=>['reserved','unknown','interrupted'].includes(c.status)).map(c=>c.turnId);
  return{replayed,planned:spec.manifest.maxCalls,incomplete,unsettled,complete:incomplete.length===0&&unsettled.length===0,
    semanticVerdict:'Replay validates technical preservation, not semantic quality. Never makes API calls.'};
}
