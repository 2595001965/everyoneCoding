import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 105_000,
  expect: { timeout: 25_000 },
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 960 },
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.ATLAS_TEST_CHROMIUM_PATH },
  },
});
