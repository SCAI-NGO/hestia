// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from '@playwright/test';

// For a machine that has a Chromium already. Firefox and WebKit always come from Playwright, which patches them.
const executablePath = process.env.HESTIA_E2E_CHROMIUM;

export default defineConfig({
  testDir: '.',
  // Every test has a server of its own (stack.ts).
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  ...(process.env.CI ? { workers: '100%' } : {}),
  // Generous, for a busy machine: a test that works never waits this long.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  // None of these by default: they would hold passwords, tokens and notes.
  use: { trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', launchOptions: executablePath ? { executablePath } : {} },
    },
    { name: 'firefox', use: { browserName: 'firefox' } },
    // On Linux: close to Safari, but not Safari.
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
