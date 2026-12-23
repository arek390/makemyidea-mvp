import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
if (process.env.VERCEL || process.env.NODE_ENV === 'production') throw new Error('LOCAL_DEVELOPMENT_ONLY')
const root = fileURLToPath(new URL('../', import.meta.url))
execFileSync(process.execPath, [fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url)), '-p', 'tsconfig.lpm-runner.json'], { cwd: root, stdio: 'inherit' })
const { browserMain } = await import('../node_modules/.cache/problem-lpm/scripts/lpmBrowserServer.js')
await browserMain(process.argv.slice(2))
