import { defineConfig, devices } from '@playwright/test';

const PORT = 4329;

// Runs against the built site (npm run build), exactly as it is deployed. No test touches the real network.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://localhost:${PORT}/bitcoin-tools/`, trace: 'retain-on-failure', locale: 'en-US', timezoneId: 'UTC' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /site\.spec\.ts/ },
  ],
  // --ignore-lock keeps the server in the foreground, so Playwright can stop it.
  webServer: { command: `npx astro preview --ignore-lock --port ${PORT}`, url: `http://localhost:${PORT}/bitcoin-tools/`, reuseExistingServer: !process.env.CI },
});
