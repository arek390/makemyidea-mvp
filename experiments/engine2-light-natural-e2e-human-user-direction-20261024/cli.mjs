import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { configuration, ROOT, DATA, DATA_V3, preflight, prepare, checkApproval, readJson, freshJson, fail } from './config.mjs';
import { PilotEngine, liveAdapter, sessionSummary } from './pilot.mjs';
import { DemoAdapter } from '../engine2-light-phase2b/transport.mjs';
import { replay } from './replay.mjs';

export async function openPilot({ mode='mock', root, approval, apiKey, adapter, contract='v2' }={}) {
  const liveRoot = contract === 'v3' ? DATA_V3 : DATA;
  if(mode==='live' && (root && path.resolve(root)!==liveRoot || adapter))throw fail('LIVE_OVERRIDE_FORBIDDEN');
  const target=mode==='live'?liveRoot:path.resolve(root), spec=await preflight(target,mode,contract);
  if(mode==='live'){checkApproval(approval,spec);if(!apiKey?.trim())throw fail('OPENAI_API_KEY_REQUIRED');}
  await fs.mkdir(path.dirname(target),{recursive:true});await fs.mkdir(target,{mode:0o700});
  await freshJson(path.join(target,'manifest.json'),spec);
  if(mode==='live')await freshJson(path.join(target,'approval.json'),approval);
  await fs.mkdir(path.join(target,'wire'));
  const engine=new PilotEngine({root:target,config:configuration(mode,contract),adapter});
  engine.adapter=adapter??(mode==='live'?liveAdapter(engine,apiKey):new DemoAdapter());
  await engine.initialize();const v=await engine.create();
  return {engine,id:v.session.id,root:target};
}
function display(v) {
  console.log('\n'+(v.session.messages.filter(m=>m.role==='assistant').at(-1)?.text??'(brak odpowiedzi facylitatora)'));
  console.log(JSON.stringify({turn:v.session.phase2b.turns.at(-1),reliability:v.evaluationReliability,
    readiness:v.problemReadiness,perspectives:v.session.phase2b.perspectives ?? null,problems:v.session.phase2b.problems.items,
    activeMatrix:v.activeMatrix,pending:v.pending,usage:v.roleTotals,
    memoryAdmission:Object.values(v.session.classifications).at(-1)?.diagnostics,
    problemAdmission:Object.values(v.session.phase2b.problems.admissions).at(-1)},null,2));
}
async function main() {
  const [command,...args]=process.argv.slice(2), option=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  if(command==='preflight'){const p=await prepare(args.includes('--perspectives') ? 'v3' : 'v2');console.log(JSON.stringify({scopeHash:p.scopeHash,bounds:p.manifest.bounds,reservationSumUsd:p.reservationSumUsd,maxUsd:1.08},null,2));return;}
  if(command==='replay'){if(!option('--run'))throw fail('RUN_PATH_REQUIRED');console.log(JSON.stringify(await replay(path.resolve(option('--run'))),null,2));return;}
  if(!['live','demo'].includes(command))throw fail('USE_PREFLIGHT_DEMO_LIVE_OR_REPLAY');
  const live=command==='live';
  if(live&&!option('--approval'))throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
  // Live is a human-operated pilot, not a redirected batch. Refuse before creating data.
  if(live&&!process.stdin.isTTY)throw fail('LIVE_REQUIRES_INTERACTIVE_TTY');
  console.log(`START Natural E2E ${live?'LIVE':'DEMO'} · Node ${process.version} · stdin TTY=${Boolean(process.stdin.isTTY)}`);
  // Supplying output enables terminal-mode Ctrl+C handling. Also handle SIGINT
  // delivered by the OS (e.g. redirected stdout) so finalization is not skipped.
  const rl=readline.createInterface({input:process.stdin,output:process.stdout,
    terminal:Boolean(process.stdin.isTTY&&process.stdout.isTTY),crlfDelay:Infinity,prompt:'Ty> '});
  const lines=rl[Symbol.asyncIterator]();
  let buffer=[], pilot, interrupted=false, endReason='EOF — zamknięto stdin';
  const interrupt=()=>{interrupted=true;endReason='SIGINT — Ctrl+C';rl.close();};
  rl.on('SIGINT',interrupt);process.on('SIGINT',interrupt);
  try {
    console.log('Inicjalizacja sesji; żadne wywołanie modelu nie rusza przed /send.');
    pilot=await openPilot({contract:args.includes('--perspectives')?'v3':'v2',mode:live?'live':'mock',root:live?undefined:path.join(await fs.mkdtemp(path.join(os.tmpdir(),'natural-e2e-demo-')),'session'),
      approval:live?await readJson(option('--approval')):undefined,apiKey:live?process.env.OPENAI_API_KEY:undefined});
    const {engine,id,root}=pilot;
    console.log(`Natural E2E ${live?'LIVE — płatne API':'DEMO — bez API'}\nDane: ${root}\nWpisz wiadomość (wiele linii), potem /send. /status, /end; przy propozycji perspektywy: /continue lub /explore. Ctrl+C kończy; brak automatycznego wznowienia.\nOczekuję na wiadomość użytkownika.`);
    if(!rl.closed)rl.prompt();
    for await(const line of lines){
      try {
      if(interrupted)break;
      if(line==='/end'){endReason='/end — decyzja użytkownika';break;}
      if(line==='/status'){display(await engine.view(id));continue;}
      if(['/continue','/explore'].includes(line)) {
        const offer = (await engine.view(id)).session.phase2b.perspectives?.offer;
        if(!offer){console.log('Brak aktualnej propozycji perspektywy.');continue;}
        await engine.choosePerspective(id,{key:randomUUID(),offerId:offer.id,choice:line==='/continue'?'continue':'explore'});
        await engine.idle();display(await engine.view(id));continue;
      }
      if(line==='/cancel'){buffer=[];continue;}
      if(line!=='/send'){buffer.push(line);continue;}
      const text=buffer.join('\n');if(!text.trim())continue;
      await engine.submit(id,{key:randomUUID(),text});buffer=[];await engine.idle();
      const view=await engine.view(id);display(view);
      if(!view.evaluationReliability.reliableForE2E){endReason='E2E_UNRELIABLE_STOP';console.log('STOP: sesja niewiarygodna do oceny E2E. Odrzucone zmiany NIE zostały zastosowane. Brak kolejnych wywołań.');break;}
      if(view.session.phase2b.turns.length>=engine.config.maxTurns){endReason='TURN_LIMIT';console.log('Osiągnięto limit bezpieczeństwa tur; nie wymuszono ready.');break;}
      } finally {if(!rl.closed)rl.prompt();}
    }
  } catch(e) {
    endReason=`BŁĄD: ${/^[A-Z_]+$/.test(e.code??'')?e.code:'LOCAL_PILOT_ERROR'}`;throw e;
  } finally {
    rl.close();process.stdin.pause();
    try {
      if(pilot){const {engine,id,root}=pilot;await engine.idle();
        await freshJson(path.join(root,'summary.json'),await sessionSummary(engine,id));
        await freshJson(path.join(root,'export.json'),await engine.diagnostics(id));
        console.log(`Zapisano summary.json oraz export.json w ${root}. Oceny człowieka pozostają puste.`);}
      console.log(`KONIEC Natural E2E: ${endReason}.`);
    } finally {process.removeListener('SIGINT',interrupt);}
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)
  await main().catch(e=>{console.error(/^[A-Z_]+$/.test(e.code??'')?e.code:'LOCAL_PILOT_ERROR');process.exitCode=1;});
