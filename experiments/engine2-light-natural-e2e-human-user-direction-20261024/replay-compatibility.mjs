// Exact archived manifests. Replay only; NEVER an approval bypass.
import { digest } from '../engine2-light-phase2b/config.mjs';
const archived = [
  {
    "path": "experiments/engine2-light-natural-e2e/data/live-perspectives-browser/manifest.json",
    "hash": "176189c58f168c0a396fe10be7217f71fd012d8b487fe930db2c5b4cd418960e"
  },
  {
    "path": "experiments/engine2-light-natural-e2e/data/live-perspectives/manifest.json",
    "hash": "654a6c95e2c93b1617c588f229f9f4790de722b8f03f504a521d3af09ade2630"
  },
  {
    "path": "experiments/engine2-light-natural-e2e/data/offline-cli-recovery/manifest.json",
    "hash": "45786d28205b906f044c29ce11ed83ec4dc30405277a1d76c43be7e11817b2c7"
  },
  {
    "path": "experiments/engine2-light-natural-e2e/data/live-first/manifest.json",
    "hash": "8bd73a3aee99a50dd83db3cce7f20be20d67479e11081a653fef041087b188d3"
  },
  {
    "path": "experiments/engine2-light-natural-e2e/data/offline-validation/manifest.json",
    "hash": "4a4a7c366e02da13c10ac0b9c01eb1683d0cba2f159d1b9f0cc90a2ab14435f7"
  },
  {
    "path": "experiments/engine2-light-autonomous-runner/data/auto-first/manifest.json",
    "hash": "8b9633fdeb173ab1d5d3017f3bf459930c60651d35279778946103a15c275e5c"
  },
  {
    "path": "experiments/engine2-light-autonomous-runner/data/auto-second/manifest.json",
    "hash": "89fc707705b1e896ea54df344c5297f678204c071de8e9f08d9e71c059727211"
  },
  {
    "path": "experiments/engine2-light-autonomous-runner/data/offline-validation/manifest.json",
    "hash": "5950236e22d8f786c7913ce76d8e6f74e1e441a0423cfa756c9cf73af229e07f"
  },
  {
    "path": "experiments/engine2-light-autonomous-runner/data/auto-first/auto-manifest.json",
    "hash": "ed64b9763fd01d4f7bd8407d2bfc6abee236fef16c8495e6a412a4f38a817ede"
  },
  {
    "path": "experiments/engine2-light-autonomous-runner/data/auto-second/auto-manifest.json",
    "hash": "a8484dc8503b1427fb0865575a1c6686465f2a3e24831d882a6c1b504b17e0c4"
  },
  {
    "path": "experiments/engine2-light-autonomous-runner/data/offline-validation/auto-manifest.json",
    "hash": "da986a6695f749ef99e87ae3569166000852925a188def7c28ea28f28c9d98c4"
  }
];
export function knownHistoricalReplay(spec) { return digest(spec.manifest) === spec.scopeHash && archived.some(e => e.hash === digest(spec)); }
