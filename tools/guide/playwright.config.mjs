// User guide screenshots (docs/guide). Not part of `npm run e2e`: run with `npm run guide:shots`.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /shots\.spec\.mjs$/,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results/guide',
});
