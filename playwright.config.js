import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'test',
  testMatch: '*.spec.js',
  fullyParallel: true,
  workers: 4,
  use: { baseURL: 'http://localhost:4182', locale: 'en-GB', channel: process.env.CI ? undefined : 'chrome' },
  webServer: { command: 'node test/serve.mjs', url: 'http://localhost:4182', reuseExistingServer: true },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
