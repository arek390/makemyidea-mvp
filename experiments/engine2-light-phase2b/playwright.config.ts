import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './browser', workers: 1, retries: 0,
  outputDir: './test-results', reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5190', browserName: 'chromium',
    trace: 'retain-on-failure', screenshot: 'only-on-failure', permissions: ['clipboard-read', 'clipboard-write'] },
  webServer: {
    command: 'env LIGHT_FACILITATOR_CONTRACT=v3 node experiments/engine2-light-phase2b/server.mjs --mock --ephemeral --port 5190',
    cwd: '../..', url: 'http://127.0.0.1:5190/api/config', reuseExistingServer: false, timeout: 30000,
  },
});
