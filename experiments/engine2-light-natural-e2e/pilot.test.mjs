import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openPilot } from './cli.mjs';
import { configuration, preflight, checkApproval, DATA, readJson } from './config.mjs';
import { sessionSummary } from './pilot.mjs';
import { replay } from './replay.mjs';
import { CallLedger, callConfig } from '../engine2-light-model-ab/transport.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';

const add=text=>({kind:'add',category:'asIs',text,context:'Wypowiedź użytkownika.'});
const problem=(id,source)=>({op:id?'update':'add',...(id?{targetId:id}:{}),kind:'problem',description:'Trzeba zweryfikować pomiar.',
  sourceMessageIds:[source],readiness:'needs_exploration',missing:['Nieznana przyczyna'],rationale:'Możliwe dalsze sprawdzenie.'});
async function setup(t,handler){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'natural-e2e-test-')),seen=[];
 const adapter={generate:async(body,options)=>{
   const context=JSON.parse(options.request.messages[1].content);seen.push({body,role:options.role,context});
   const result=handler?await handler(options.role,context,seen):options.role==='classifier'
     ?{items:[add(context.messages.at(-1).text)],tensions:[]}
     :{reply:'Jak można zweryfikować pomiar?',changes:[problem(context.problems[0]?.id,context.currentMessageId)],question:null};
   return {model:body.model,content:JSON.stringify(result)};
 }};
 const f=await openPilot({root:path.join(temp,'session'),adapter});
 t.after(async()=>{await f.engine.idle();await fs.rm(temp,{recursive:true,force:true});});
 return {...f,seen};
}
async function turn(f,text,key=randomUUID()){await f.engine.submit(f.id,{key,text});await f.engine.idle();return f.engine.view(f.id);}
test('natural pipeline uses own Luna memory and Mini history; exact original services and replay',async t=>{
 const f=await setup(t);await turn(f,'Mam 3 czujniki.');const v=await turn(f,'Próba obrotu została wykonana.');
 assert.equal(f.seen.length,4);assert.deepEqual(f.seen.map(x=>x.body.model),['gpt-6-luna','gpt-5.4-mini','gpt-6-luna','gpt-5.4-mini']);
 assert.equal(f.seen[0].context.messages.length,1);assert.equal(f.seen[1].context.history.length,1);
 assert.equal(f.seen[1].context.activeMatrix.asIs[0].text,'Mam 3 czujniki.');
 assert.equal(f.seen[2].context.messages[1].text,'Jak można zweryfikować pomiar?');
 assert.equal(f.seen[3].context.history.length,3);assert.equal(v.session.messages.length,4);
 assert.equal(v.problemReadiness.conversationReady,false);assert.equal(v.evaluationReliability.reliableForE2E,true);
 assert.equal((await replay(f.root)).replayed,2);
 const summary=await sessionSummary(f.engine,f.id);assert.equal(summary.turnCount,2);assert.equal(summary.manual.firstReadyOpportunityTurn,null);
 assert.ok(summary.turns.every(t=>t.manual.repeatedQuestion===null));
});
test('INVALID_USER_SOURCE rejects real update, preserves old problem and reply, stops next turn without repair',async t=>{
 let fac=0;const f=await setup(t,(role,c)=>role==='classifier'?{items:[add(c.messages.at(-1).text)],tensions:[]}:
   {reply:'Uwzględniam korektę w odpowiedzi.',changes:[problem(c.problems[0]?.id,++fac===1?c.currentMessageId:'nonexistent-user-uuid')],question:null});
 const first=await turn(f,'Pierwszy opis.');const old=structuredClone(first.session.phase2b.problems.items);
 const key=randomUUID(),last=await turn(f,'Korekta użytkownika.',key);
 assert.equal(last.session.phase2b.turns.at(-1).status,'partial');assert.equal(last.evaluationReliability.reliableForE2E,false);
 assert.deepEqual(last.session.phase2b.problems.items,old);
 const receipt=Object.values(last.session.phase2b.problems.admissions).at(-1);
 assert.equal(receipt.rejected[0].code,'INVALID_USER_SOURCE');assert.equal(receipt.applied.length,0);
 assert.equal(receipt.rejected[0].operation.sourceMessageIds[0],'nonexistent-user-uuid');
 assert.equal(last.session.messages.at(-1).text,receipt.reply);
 await assert.rejects(turn(f,'Nie może wywołać API.'),{code:'E2E_UNRELIABLE_STOP'});
 await turn(f,'Korekta użytkownika.',key);assert.equal(f.seen.length,4);
 assert.equal((await replay(f.root)).replayed,2);
 assert.equal((await sessionSummary(f.engine,f.id)).rejectedProblemChanges,1);
});
test('classifier rejection stops before facilitator but unclassified conversational instruction may continue',async t=>{
 const f=await setup(t,()=>({items:[add('Zachowany fakt'),{kind:'withdraw',targetId:'missing',reason:'Błąd'}],tensions:[]}));
 const v=await turn(f,'Nowy fakt.');assert.equal(f.seen.length,1);assert.equal(v.session.records[0].text,'Zachowany fakt');
 assert.equal(v.session.phase2b.turns[0].facilitatorStatus,'skipped');assert.equal(v.evaluationReliability.reliableForE2E,false);
 assert.equal((await replay(f.root)).replayed,1);
 const g=await setup(t,(role,c)=>role==='classifier'?{items:[{kind:'unclassified',text:c.messages.at(-1).text,reason:'Polecenie konwersacyjne.'}],tensions:[]}:
 {reply:'Podsumowanie.',changes:[],question:null});
 const ok=await turn(g,'Podsumuj.');assert.equal(g.seen.length,2);assert.equal(ok.evaluationReliability.reliableForE2E,true);
});
test('transport failure stops all further turns; no fallback and original message is durable',async t=>{
 const f=await setup(t,()=>{throw new Error('secret must not be logged');});const v=await turn(f,'Zachowaj wiadomość.');
 assert.equal(v.calls[0].error,'TRANSPORT_ERROR');assert.equal(v.session.messages.length,1);
 assert.equal(v.session.phase2b.turns[0].facilitatorStatus,'skipped');assert.equal(v.evaluationReliability.reliableForE2E,false);
 await assert.rejects(turn(f,'Kolejna'),{code:'E2E_UNRELIABLE_STOP'});assert.equal(f.seen.length,1);
 assert.ok(!JSON.stringify(await f.engine.diagnostics(f.id)).includes('secret must'));
});
test('concurrency, idempotency, single session, hard turn bound without forcing ready',async t=>{
 let release;const gate=new Promise(r=>release=r);
 const f=await setup(t,async(role,c)=>{if(role==='classifier')await gate;return role==='classifier'?{items:[],tensions:[]}:{reply:'Pytanie',changes:[],question:null};});
 const key=randomUUID();await f.engine.submit(f.id,{key,text:'Opis.'});
 await assert.rejects(f.engine.submit(f.id,{key:randomUUID(),text:'Równolegle.'}),{code:'TURN_IN_PROGRESS'});
 release();await f.engine.idle();await turn(f,'Opis.',key);assert.equal(f.seen.length,2);
 f.engine.config.maxTurns=1;
 await assert.rejects(turn(f,'Nowa'),{code:'TURN_LIMIT'});await assert.rejects(f.engine.create('another-key'),{code:'SINGLE_SESSION_ONLY'});
 assert.equal((await f.engine.view(f.id)).problemReadiness.conversationReady,false);
});
test('preflight derives worst-case cost, rejects unapproved/old scopes; no live directory without approval',async()=>{
 const s=await preflight();assert.equal(s.manifest.maxTurns,12);assert.equal(s.manifest.config.limits.totalCalls,24);
 assert.ok(Math.abs(s.reservationSumUsd-1.075008)<1e-12);
 assert.ok(s.manifest.bounds.classifier.totalUsd<=.14);assert.ok(s.manifest.bounds.facilitator.totalUsd<=.94);
 assert.throws(()=>checkApproval({approved:false},s),/APPROVAL/);
 assert.throws(()=>checkApproval({approved:true,scopeHash:'old',maxUsd:1.08,maxCalls:24,dataRoot:DATA},s),/APPROVAL/);
 await assert.rejects(openPilot({mode:'live',approval:{approved:false}}),/APPROVAL/);
 await assert.rejects(openPilot({mode:'live',root:'/tmp/other',approval:{approved:false}}),/LIVE_OVERRIDE_FORBIDDEN/);
});
test('existing shared ledger enforces role and total limits before any provider call',async t=>{
 const f=await setup(t);await turn(f,'Opis.');const req=f.seen[0];
 const config=configuration('live');config.limits.classifierUsd=.0000001;
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'natural-budget-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const ledger=new CallLedger(new FileSessionStore(root),config);
 const original=(await f.engine.ledger.all())[0];
 const blocked=await ledger.reserve({sessionId:f.id,turnId:'budget-test',role:'classifier',request:original.request});
 assert.equal(blocked.error,'BUDGET_LIMIT');assert.equal(blocked.status,'blocked');
 config.limits.classifierUsd=.14;config.limits.totalUsd=.0000001;
 const totalBlocked=await ledger.reserve({sessionId:f.id,turnId:'total-budget-test',role:'classifier',request:original.request});
 assert.equal(totalBlocked.error,'BUDGET_LIMIT');
});
test('ready may be admitted after first turn and does not force another question or generate a plan',async t=>{
 const f=await setup(t,(role,c)=>role==='classifier'?{items:[add(c.messages.at(-1).text)],tensions:[]}:
 {reply:'Mamy wystarczające dane do zaplanowania pomiaru.',changes:[{...problem(null,c.currentMessageId),readiness:'ready',missing:[]}],question:null});
 const v=await turn(f,'Potrzebuję porównania dwóch pomiarów.');assert.equal(v.problemReadiness.conversationReady,true);
 assert.equal(v.session.phase2b.turns.length,1);assert.equal(f.seen.length,2);
 assert.equal((await replay(f.root)).complete,true);
});
