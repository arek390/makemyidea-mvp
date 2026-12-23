import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/browser-lpm', workers: 1, retries: 0,
  outputDir: 'node_modules/.cache/lpm-browser-results',
  use: { baseURL: 'http://127.0.0.1:5176', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: [
    { command: 'node tests/browser-lpm/server.mjs', url: 'http://127.0.0.1:5176/dev/engine2-lpm', reuseExistingServer: false, timeout: 30000 },
    { command: 'npm run dev -- --host 127.0.0.1 --port 5177', url: 'http://127.0.0.1:5177', reuseExistingServer: false, timeout: 30000, env: { LPM_DEV_PORT: '5176' } },
  ],
})
