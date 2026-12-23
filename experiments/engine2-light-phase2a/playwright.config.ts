import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './browser', workers: 1, retries: 0,
  outputDir: './test-results', reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5188', browserName: 'chromium',
    trace: 'retain-on-failure', screenshot: 'only-on-failure', permissions: ['clipboard-read', 'clipboard-write'] },
  webServer: {
    command: 'node experiments/engine2-light-phase2a/server.mjs --mock --ephemeral --port 5188',
    cwd: '../..', url: 'http://127.0.0.1:5188/api/config', reuseExistingServer: false, timeout: 30000,
  },
});
