import { spawn } from 'node:child_process'

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const nodeCommand = process.execPath
// Pin one port for both the Vite entry redirect and the local LPM process.
const lpmEnv = { ...process.env, LPM_DEV_PORT: process.env.LPM_DEV_PORT || '5175' }
const lpmBackend = spawn(nodeCommand, ['scripts/run-lpm-browser.mjs'], {
  stdio: 'inherit',
  shell: false,
  env: lpmEnv,
})

const frontend = spawn(npmCommand, ['run', 'dev'], {
  stdio: 'inherit',
  shell: false,
  env: lpmEnv,
})

const backend = spawn(nodeCommand, ['--watch', 'server.mjs'], {
  stdio: 'inherit',
  shell: false,
  env: {
    ...process.env,
    PORT: process.env.PORT || '8787',
    HOST: process.env.HOST || '127.0.0.1',
  },
})

const shutdown = (code = 0) => {
  frontend.kill('SIGINT')
  backend.kill('SIGINT')
  lpmBackend.kill('SIGINT')
  process.exit(code)
}

frontend.on('exit', (code) => shutdown(code ?? 0))
backend.on('exit', (code) => shutdown(code ?? 0))
lpmBackend.on('exit', (code) => shutdown(code ?? 0))
for (const child of [frontend, backend, lpmBackend]) child.on('error', () => shutdown(1))

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
