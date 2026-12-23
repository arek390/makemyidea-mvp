import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './browser', workers: 1, retries: 0,
  outputDir: './browser-test-results', reporter: 'list',
  use: { browserName: 'chromium', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'full-conversation', testMatch: 'playwright.spec.ts', use: { baseURL: 'http://127.0.0.1:5191' } },
    { name: 'partial-advice', testMatch: 'partial-advice.spec.ts', use: { baseURL: 'http://127.0.0.1:5192' } },
    { name: 'human', testMatch: 'human.spec.ts', use: { baseURL: 'http://127.0.0.1:5193' } },
    { name: 'human-diagnostics', testMatch: 'human-diagnostics.spec.ts', use: { baseURL: 'http://127.0.0.1:5194' } },
  ],
  // One process/data directory per case: never reset the singleton experiment between tests.
  webServer: [5191, 5192, 5193, 5194].map(port => ({
    command: `node experiments/engine2-light-natural-e2e/browser.mjs demo ${port <= 5192 ? '--fixture partial-advice' : port === 5194 ? '--fixture human-diagnostics' : ''} ${port === 5191 ? '--fixed-replay' : ''} --port ${port}`,
    cwd: '../..', url: `http://127.0.0.1:${port}/api/config`, reuseExistingServer: false, timeout: 30000,
  })),
});
