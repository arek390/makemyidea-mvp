import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { emptyPerspectives, admitPerspective, applyPerspectiveChoice, facilitatorSchemaV3 } from './perspectives.mjs';
import { ChatEngine } from './engine.mjs';
import { configuration, fail } from './config.mjs';
import { buildFacilitatorRequest, facilitatorInstructionsV3 } from './facilitator.mjs';
import { admitProblems, emptyProblems } from './problems.mjs';
import { validate } from '../../src/engine2-light/contract.mjs';
import { openPilot } from '../engine2-light-natural-e2e/cli.mjs';
import { replay } from '../engine2-light-natural-e2e/replay.mjs';

const history = JSON.parse(await fs.readFile(new URL('./fixtures/auto-second-perspectives.json', import.meta.url)));
const observation = (activeId = null, relation = activeId ? 'continue' : 'initialize', alternative = null) => ({
  activeId, relation, name: activeId ? null : 'Geometria stanowiska', purpose: activeId ? null : history.dominantPurpose,
  rationale: 'Analiza wiarygodności toru pomiarowego; zmiana parametru nadal bada ten sam cel.', alternative });
const alternative = (messageId, existingId = null) => ({ existingId, name: 'Odwzorowanie docisku uszczelki',
  purpose: history.distinctPurpose, contrast: 'Walidacja docisku w podatnym zastosowaniu zamiast przypisania asymetrii sztywnemu stanowisku.',
  evidenceMessageIds: [messageId], renewedReason: null, userDirectionQuote: null });
const raw = p => JSON.stringify({ reply: 'Kontrolowana odpowiedź, bez oceny modelu.', changes: [], question: null, perspective: p });
function unitState() {
  return { messages: [], phase2b: { facilitatorContract: 'v3', perspectives: emptyPerspectives(), problems: emptyProblems() } };
}
function step(s, i, relation, alt = null) {
  const source = history.turns[i-1].user;
  s.messages.push(structuredClone(source));
  const turn = {id:`turn-${i}`,messageId:source.id};
  const p = observation(s.phase2b.perspectives.activeId, relation, alt);
  const receipt = admitPerspective(s,turn,p,raw(p)); return {turn,p,receipt};
}
function dueState() {
  const s=unitState(); step(s,1,'initialize');step(s,2,'continue');step(s,3,'deepen');
  step(s,4,'continue',alternative(history.turns[3].user.id)); return s;
}

test('schema v3 and unchanged v2: semantic metadata is closed, no taxonomy, exact refs', () => {
  const value=JSON.parse(raw(observation()));
  assert.deepEqual(validate(value,facilitatorSchemaV3),[]);
  value.perspective.keyword='geometry'; assert.ok(validate(value,facilitatorSchemaV3).length);
  assert.match(facilitatorInstructionsV3,/Nie wymagaj określonej liczby rekordów/);
  assert.match(facilitatorInstructionsV3,/Nie klasyfikuj po słowach kluczowych/);
});
test('historical V-Clamp audit fixtures: opening excluded, same goal/aspect counted once; not a semantic model evaluation', () => {
  const s=unitState();
  for(const h of history.turns){const r=step(s,h.turn,h.expectedAuditRelation);
    assert.equal(s.phase2b.perspectives.round.answerIds.length,h.expectedAnswersWithoutChoice);
    assert.deepEqual(admitPerspective(s,r.turn,r.p,raw(r.p)),r.receipt);
    assert.equal(s.phase2b.perspectives.items.length,1);assert.equal(h.actualReady,false);
  }
  assert.equal(s.phase2b.perspectives.round.answerIds.length,8);
});
test('offer only after third answer; no automatic switching; different relation does not reset or count another perspective', () => {
  const s=unitState();step(s,1,'initialize');
  const early=step(s,2,'continue',alternative(history.turns[1].user.id));
  assert.equal(early.receipt.errors[0].code,'PERSPECTIVE_OFFER_NOT_DUE');assert.equal(s.phase2b.perspectives.offer,null);
  step(s,3,'deepen');const active=s.phase2b.perspectives.activeId;
  step(s,4,'continue',alternative(history.turns[3].user.id));
  assert.ok(s.phase2b.perspectives.offer);assert.equal(s.phase2b.perspectives.activeId,active);
  step(s,5,'different');assert.equal(s.phase2b.perspectives.round.answerIds.length,3);
});
test('continue resets round, declined target needs new sourced evidence, explore changes only after decision', () => {
  const s=dueState(),m=s.phase2b.perspectives,from=m.activeId,offer=structuredClone(m.offer);
  applyPerspectiveChoice(s,{id:'control',offerId:offer.id,choice:'continue'});
  assert.equal(m.activeId,from);assert.equal(m.round.answerIds.length,0);
  step(s,5,'continue');step(s,6,'deepen');
  const declined=alternative(history.turns[3].user.id,offer.targetId);
  const r=step(s,7,'continue',declined);assert.equal(r.receipt.errors[0].code,'DECLINED_PERSPECTIVE_NEEDS_NEW_EVIDENCE');
  const renewed={...alternative(history.turns[7].user.id,offer.targetId),renewedReason:'Nowe ograniczenie średnicy zmienia możliwość walidacji w zastosowaniu.'};
  step(s,8,'deepen',renewed);assert.ok(m.offer);
  applyPerspectiveChoice(s,{id:'explore',offerId:m.offer.id,choice:'explore'});
  assert.equal(m.activeId,offer.targetId);assert.equal(m.items.length,2);assert.equal(m.round.answerIds.length,0);
});
test('bad active ID, fabricated source and same-ID alternative fail technically; correct reply and problem metadata survive', () => {
  const s=dueState();s.phase2b.perspectives.offer=null;
  const turn={id:'bad',messageId:s.messages.at(-1).id},p=observation('unknown');
  assert.equal(admitPerspective(s,turn,p,raw(p)).errors[0].code,'INVALID_ACTIVE_PERSPECTIVE');
  const good=observation(s.phase2b.perspectives.activeId,'continue',alternative('unknown'));
  assert.equal(admitPerspective(s,{...turn,id:'bad-source'},good,raw(good)).errors[0].code,'INVALID_ALTERNATIVE_EVIDENCE');
  good.alternative=alternative(turn.messageId,s.phase2b.perspectives.activeId);
  assert.equal(admitPerspective(s,{...turn,id:'same'},good,raw(good)).errors[0].code,'INVALID_ALTERNATIVE_REFERENCE');
  const value=JSON.parse(raw(p));value.changes=[{op:'add',kind:'problem',description:'Ustalić źródło asymetrii.',sourceMessageIds:[turn.messageId],
    missing:['Przyczyna asymetrii'],rationale:'Zamienić czujniki zachowując geometrię; porównać, czy minimum podąża za czujnikiem, czy pozycją; sprawdzić dostępność montażu.'}];
  const a=admitProblems(s,turn.id,turn.messageId,JSON.stringify(value));assert.ok(a.reply);assert.equal(s.phase2b.problems.items[0].readiness,undefined);
});
test('problem admission is independent of perspective counters and does not assign readiness', () => {
  const s=unitState();step(s,1,'initialize');const t=s.messages[0];
  admitProblems(s,'ready',t.id,JSON.stringify({reply:'Możemy zaplanować próbę z kontrolą położenia i powtarzalności; przyczyna pozostaje hipotezą.',question:null,
    changes:[{op:'add',kind:'problem',description:'Sprawdzić tor siły.',sourceMessageIds:[t.id],missing:['Wynik próby'],
      rationale:'Wykonać kontrolowany obrót na dostępnym stanowisku, z tym samym obciążeniem; zapisać trzy odczyty i porównać minimum względem śruby.'}],perspective:observation(s.phase2b.perspectives.activeId)}));
  assert.equal(s.phase2b.perspectives.round.answerIds.length,0);assert.equal(s.phase2b.problems.items[0].readiness,undefined);
});

async function setup(t, handler, {pilot=false}={}) {
  const parent=await fs.mkdtemp(path.join(os.tmpdir(),'perspective-test-')),root=path.join(parent,'run'),seen=[];
  const adapter={generate:async(body,options)=>{
    seen.push({body,...options});
    if(handler){const result=await handler(body,options);if(result)return result;}
    if(options.role==='classifier')return {model:body.model,content:'{"items":[],"tensions":[]}'};
    const c=JSON.parse(options.request.messages[1].content),p=observation(c.perspectives.activeId,'continue');
    if(!c.perspectives.activeId)Object.assign(p,observation());
    if(c.perspectiveRound.mayOfferAfterCurrentAnswer) {
      const known=c.perspectives.items.find(i=>i.id!==c.perspectives.activeId);
      p.alternative=alternative(c.currentMessageId,known?.id ?? null);
      if(known)p.alternative.renewedReason='Kontrolowany fixture: nowa informacja zmienia warunki walidacji w zastosowaniu.';
    }
    const response = JSON.parse(raw(p));
    if (c.control?.choice === 'explore') response.question = {
      text: 'Jakie warunki zastosowania różnią się od warunków na stanowisku?',
      purpose: 'Otworzyć wybrany cel oceny reprezentatywności.', expectedImpact: 'Ustalić nowe ograniczenia przenoszenia wyników.' };
    return {model:body.model,content:JSON.stringify(response)};
  }};
  let engine,id,config;
  if(pilot){const opened=await openPilot({mode:'mock',root,adapter,contract:'v3'});({engine,id}=opened);config=engine.config;}
  else {config=configuration({LIGHT_FACILITATOR_CONTRACT:'v3'});engine=new ChatEngine({root,config,adapter});await engine.initialize();id=(await engine.create(randomUUID())).session.id;}
  t.after(async()=>{await engine.idle();await fs.rm(parent,{recursive:true,force:true});});
  return {engine,id,root,config,adapter,seen};
}
async function send(f,i){await f.engine.submit(f.id,{key:randomUUID(),text:history.turns[i-1].user.text});await f.engine.idle();return f.engine.view(f.id);}
async function offer(f){for(let i=1;i<=4;i++)await send(f,i);return (await f.engine.view(f.id)).session.phase2b.perspectives.offer;}

test('real pipeline both choices: Mini only, no user facts, next Luna unblocked, counter and IDs durable on reload', async t => {
  const f=await setup(t),o=await offer(f),before=await f.engine.view(f.id);
  const body={key:randomUUID(),offerId:o.id,choice:'continue'};
  await f.engine.choosePerspective(f.id,body);await f.engine.idle();
  let v=await f.engine.view(f.id);assert.equal(v.calls.length,9);assert.equal(v.calls.at(-1).role,'facilitator');
  assert.equal(v.session.messages.filter(m=>m.role==='user').length,4);
  assert.deepEqual(v.session.records,before.session.records);assert.deepEqual(v.session.classifications,before.session.classifications);
  assert.equal(v.session.phase2b.perspectives.round.answerIds.length,0);
  assert.equal(v.session.phase2b.turns.at(-1).classifierStatus,'skipped_control');
  const restart=new ChatEngine(f);await restart.initialize();await restart.choosePerspective(f.id,body);await restart.idle();
  assert.equal((await restart.view(f.id)).calls.length,9);
  f.engine=restart;
  for(let i=5;i<=7;i++)await send(f,i);
  v=await f.engine.view(f.id);const next=v.session.phase2b.perspectives.offer;assert.ok(next);
  await f.engine.choosePerspective(f.id,{key:randomUUID(),offerId:next.id,choice:'explore'});await f.engine.idle();
  v=await f.engine.view(f.id);assert.equal(v.session.phase2b.perspectives.activeId,next.targetId);
  assert.equal(v.session.phase2b.perspectives.round.answerIds.length,0);assert.equal(v.calls.length,16);
  const request=JSON.parse(v.calls.at(-1).request.messages[1].content);
  assert.equal(request.control.choice,'explore');assert.equal(request.classifier.status,'skipped_control');
  assert.equal(request.perspectives.decisions[0].choice,'continue');
});
test('concurrent control/text, lost acknowledgement and changed key payload cannot duplicate calls or decisions', async t => {
  let release;const gate=new Promise(r=>release=r);let block=false;
  const f=await setup(t,async(_,{role})=>{if(block&&role==='facilitator')await gate;});const o=await offer(f);block=true;
  const body={key:randomUUID(),offerId:o.id,choice:'explore'};
  try {
    await Promise.all([f.engine.choosePerspective(f.id,body),f.engine.choosePerspective(f.id,body)]);
    await assert.rejects(f.engine.submit(f.id,{key:randomUUID(),text:'Równoległa wiadomość'}),{code:'TURN_IN_PROGRESS'});
    await assert.rejects(f.engine.choosePerspective(f.id,{...body,key:randomUUID()}),{code:'TURN_IN_PROGRESS'});
    await assert.rejects(f.engine.choosePerspective(f.id,{...body,choice:'continue'}),{code:'IDEMPOTENCY_CONFLICT'});
  } finally {release();await f.engine.idle();}
  await assert.rejects(f.engine.choosePerspective(f.id,{...body,key:randomUUID()}),{code:'STALE_PERSPECTIVE_OFFER'});
  const v=await f.engine.view(f.id);assert.equal(v.calls.length,9);assert.equal(v.session.phase2b.perspectives.decisions.length,1);
});
test('restart recovers saved Mini raw for control exactly once, without Luna or new reservation', async t => {
  const f=await setup(t),o=await offer(f),original=f.engine.commitFacilitator.bind(f.engine);
  f.engine.commitFacilitator=async()=>{throw Error('simulated disk interruption');};
  const body={key:randomUUID(),offerId:o.id,choice:'explore'};
  await f.engine.choosePerspective(f.id,body);await f.engine.idle();
  assert.equal((await f.engine.view(f.id)).session.phase2b.turns.at(-1).status,'interrupted');
  const restart=new ChatEngine(f);await restart.initialize();await restart.initialize();
  const v=await restart.view(f.id);assert.equal(v.calls.length,9);assert.equal(v.session.phase2b.turns.at(-1).status,'completed');
  assert.equal(v.session.phase2b.perspectives.decisions.length,1);assert.equal(v.session.messages.length,9);
  f.engine.commitFacilitator=original;
});
test('transport failure and cost gate preserve decision and block paid retry; control does not reclassify', async t => {
  let failure=false;
  const f=await setup(t,async()=>{if(failure)throw fail('TRANSPORT_ERROR');});const o=await offer(f);failure=true;
  const body={key:randomUUID(),offerId:o.id,choice:'continue'};await f.engine.choosePerspective(f.id,body);await f.engine.idle();
  let v=await f.engine.view(f.id);assert.equal(v.session.phase2b.turns.at(-1).error,'TRANSPORT_ERROR');assert.equal(v.calls.length,9);
  await f.engine.choosePerspective(f.id,body);await f.engine.idle();assert.equal(f.seen.length,9);
  assert.equal(v.session.phase2b.perspectives.decisions.length,1);
  const g=await setup(t),go=await offer(g);g.engine.config.limits.totalCalls=8;
  await g.engine.choosePerspective(g.id,{key:randomUUID(),offerId:go.id,choice:'explore'});await g.engine.idle();
  v=await g.engine.view(g.id);assert.equal(v.calls.at(-1).status,'blocked');assert.equal(v.calls.at(-1).error,'BUDGET_LIMIT');assert.equal(g.seen.length,8);
});
test('Natural E2E v3 records control snapshots and replays both choices with real admissions offline', async t => {
  const f=await setup(t,null,{pilot:true});const o=await offer(f);
  await f.engine.choosePerspective(f.id,{key:randomUUID(),offerId:o.id,choice:'continue'});await f.engine.idle();
  for(let i=5;i<=7;i++)await send(f,i);const next=(await f.engine.view(f.id)).session.phase2b.perspectives.offer;
  await f.engine.choosePerspective(f.id,{key:randomUUID(),offerId:next.id,choice:'explore'});await f.engine.idle();
  const result=await replay(f.root);assert.equal(result.complete,true);assert.equal(result.turns,9);assert.equal(result.calls,16);
});

test('control interrupted before reservation stays a control on restart, does not create failed user classification', async t => {
  const f=await setup(t),o=await offer(f),before=await f.engine.view(f.id);
  await f.engine.store.transact(f.id,s=>{
    const turn={id:randomUUID(),key:randomUUID(),kind:'perspective_choice',offerId:o.id,choice:'explore',
      messageId:s.messages.filter(m=>m.role==='user').at(-1).id,status:'facilitating',classifierStatus:'skipped_control',facilitatorStatus:'not_started'};
    turn.decision=applyPerspectiveChoice(s,turn);s.phase2b.turns.push(turn);return {state:s,value:null};
  });
  const restart=new ChatEngine(f);await restart.initialize();const v=await restart.view(f.id);
  assert.equal(v.session.phase2b.turns.at(-1).status,'interrupted');assert.equal(v.calls.length,8);
  assert.deepEqual(v.session.classifications,before.session.classifications);assert.deepEqual(v.session.messages,before.session.messages);
  assert.equal(v.session.phase2b.perspectives.activeId,o.targetId);
});
test('control HTTP endpoint rejects extra fields and cross-origin requests; exact repeated POST remains idempotent', async t => {
  const {createServer}=await import('./server.mjs'),{Readable}=await import('node:stream');
  const f=await setup(t),o=await offer(f),handler=createServer(f.engine).listeners('request')[0];
  async function request(body,origin='http://127.0.0.1:5189') {
    const req=Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{method:'POST',url:`/api/sessions/${f.id}/perspective-choices`,headers:{host:'127.0.0.1:5189',origin,'content-type':'application/json'}});
    const result={};await handler(req,{socket:{localPort:5189},writeHead(status){result.status=status;},end(data){result.body=JSON.parse(String(data));}});return result;
  }
  const body={key:randomUUID(),offerId:o.id,choice:'explore'};
  assert.equal((await request({...body,text:'This is not a user fact'})).body.error,'INVALID_BODY');
  assert.equal((await request(body,'https://outside.test')).status,403);
  assert.equal((await request(body)).status,202);await f.engine.idle();
  assert.equal((await request(body)).status,202);await f.engine.idle();assert.equal(f.seen.length,9);
});
test('new v3 preflight binds schema/prompt and directory; archived replay never authorizes LIVE', async () => {
  const {preflight,checkApproval,DATA,DATA_V3}=await import('../engine2-light-natural-e2e/config.mjs');
  const {knownHistoricalReplay}=await import('../engine2-light-natural-e2e/replay-compatibility.mjs');
  const v2=await preflight(DATA,'live'),v3=await preflight(DATA_V3,'live','v3');
  assert.notEqual(v2.scopeHash,v3.scopeHash);assert.notEqual(v2.manifest.facilitatorSchemaHash,v3.manifest.facilitatorSchemaHash);
  assert.notEqual(v2.manifest.facilitatorPromptHash,v3.manifest.facilitatorPromptHash);assert.deepEqual(v2.manifest.config.models,v3.manifest.config.models);
  assert.deepEqual(v2.manifest.config.limits,v3.manifest.config.limits);
  const old=JSON.parse(await fs.readFile(new URL('../engine2-light-autonomous-runner/data/auto-second/manifest.json',import.meta.url)));
  assert.equal(knownHistoricalReplay(old),true);const changed=structuredClone(old);changed.reservationSumUsd=0;assert.equal(knownHistoricalReplay(changed),false);
  assert.throws(()=>checkApproval({approved:true,scopeHash:old.scopeHash,maxUsd:1.08,maxCalls:24,dataRoot:DATA_V3},v3),{code:'APPROVAL_REQUIRED_OR_MISMATCH'});
});
test('pending offer not duplicated each turn and no alternative is invented when Mini supplies null', () => {
  const s=dueState(),offered=structuredClone(s.phase2b.perspectives.offer);
  const r=step(s,5,'continue',alternative(history.turns[4].user.id));
  assert.equal(r.receipt.errors[0].code,'PERSPECTIVE_OFFER_PENDING');assert.deepEqual(s.phase2b.perspectives.offer,offered);
  const clean=unitState();for(let i=1;i<=6;i++)step(clean,i,i===1?'initialize':'continue');
  assert.equal(clean.phase2b.perspectives.offer,null);assert.equal(clean.phase2b.perspectives.items.length,1);
});

test('transport version bound to config: v3 cannot be sent under v2 approval/configuration', async t => {
  const {bodyFor}=await import('./transport.mjs');
  const f=await setup(t);await send(f,1);const request=f.seen.find(c=>c.role==='facilitator').request;
  assert.doesNotThrow(()=>bodyFor(request,'facilitator',f.config));
  assert.throws(()=>bodyFor(request,'facilitator',configuration()),{code:'CONTRACT_MISMATCH'});
});

test('control events do not consume maxTurns; user messages and LLM calls retain their own ceilings', async t => {
  const f=await setup(t),o=await offer(f);f.engine.config.maxTurns=4;
  await f.engine.choosePerspective(f.id,{key:randomUUID(),offerId:o.id,choice:'continue'});await f.engine.idle();
  await assert.rejects(f.engine.submit(f.id,{key:randomUUID(),text:'Nie obchodź limitu.'}),{code:'TURN_LIMIT'});
  const view=await f.engine.view(f.id);
  assert.equal(view.calls.length,9);assert.deepEqual(view.counters,{userTurns:4,controlEvents:1,llmCalls:9});
});
