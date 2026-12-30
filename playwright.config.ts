import { defineConfig, devices } from '@playwright/test';

// Runs against the production build (vite preview) with the locally installed Microsoft Edge,
// so no browser download is needed and the service worker is exercised as well.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  // With several browsers starting at once, a new page can freeze for about 5 s (v1.0.1 did too): wait it out.
  expect: { timeout: 15_000 },
  // Every test has its own browser context and storage, so tests can share one preview server.
  fullyParallel: true,
  workers: process.env.CI ? 2 : 5,
  // Shared CI machines hiccup: one retry, and the report still marks the test as flaky.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173/',
    channel: 'msedge',
    acceptDownloads: true,
    viewport: { width: 1400, height: 900 },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1400, height: 900 } }, grepInvert: /@mobile/ },
    { name: 'mobile', use: { channel: 'msedge', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, grep: /@mobile/ },
  ],
  webServer: {
    command: 'npx vite build && npx vite preview --port 4173 --host 127.0.0.1 --strictPort',
    url: 'http://127.0.0.1:4173/',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
