import { defineConfig } from '@playwright/test'

// The server is managed by the developer. Never start a replacement process.
export default defineConfig({
  testDir: 'tests/browser-lpm-existing',
  workers: 1,
  retries: 0,
  outputDir: 'node_modules/.cache/lpm-existing-browser-results',
  use: {
    baseURL: process.env.LPM_EXISTING_BASE_URL || 'http://127.0.0.1:5173',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
