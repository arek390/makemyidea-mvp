import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
execFileSync(process.execPath, [fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url)), '-p', 'tsconfig.lpm-runner.json'], { cwd: root, stdio: 'inherit' })
const { main } = await import('../node_modules/.cache/problem-lpm/scripts/lpmRunner.js')
await main(process.argv.slice(2))
