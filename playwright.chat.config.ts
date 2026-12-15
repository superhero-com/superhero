import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'chat-delivery.spec.ts',
  workers: 1,
  timeout: 180_000,
  reporter: 'list',
  outputDir: process.env.CHAT_TEST_OUTPUT || '/tmp/superhero-chat-playwright',
  use: { baseURL: 'http://localhost:5186', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: devices['Desktop Chrome'] }],
  webServer: {
    // Vite refuses a second dev server for the same project without --bypass-lock.
    command: 'npm run dev -- --host 127.0.0.1 --port 5186 --strictPort --bypass-lock',
    env: {
      VITE_NOSTR_RELAY_URLS: 'ws://127.0.0.1:18777',
      VITE_NEARBY_RELAY_URL: 'ws://127.0.0.1:18778',
      VITE_WEBAUTHN_RP_ID: 'localhost',
    },
    url: 'http://localhost:5186',
    reuseExistingServer: false,
  },
});
