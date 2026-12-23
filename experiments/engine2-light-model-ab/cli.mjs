import path from 'node:path';
import { ROOT, readJson } from './config.mjs';
import { freeze } from './fixtures.mjs';
import { preflight, run, replay } from './harness.mjs';
const [command,...args]=process.argv.slice(2);
const option=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
try {
  let result;
  if(command==='freeze') {const f=await freeze();result={checkpoints:f.checkpoints.length,supplements:f.supplements.length,baseline:f.reference};}
  else if(command==='preflight') {const p=await preflight();result={scopeHash:p.scopeHash,calls:p.manifest.maxCalls,proposedMaxUsd:p.manifest.maxUsd,reservationSumUsd:p.reservationSumUsd,runDirectory:p.manifest.runDirectory};}
  else if(command==='offline') result=await run({outDirectory:option('--out')??path.join(ROOT,'runs/offline-first')});
  else if(command==='live') {
    if(!option('--approval'))throw Error('APPROVAL_PATH_REQUIRED');
    result=await run({mode:'live',outDirectory:path.join(ROOT,'runs/paired-first-live'),approval:await readJson(option('--approval')),apiKey:process.env.OPENAI_API_KEY});
  } else if(command==='replay') {if(!option('--run'))throw Error('RUN_PATH_REQUIRED');result=await replay(option('--run'));}
  else throw Error('Use freeze | preflight | offline [--out path] | live --approval path | replay --run path');
  console.log(JSON.stringify(result,null,2));
} catch(e) { console.error(e.code??e.message);process.exitCode=1; }
