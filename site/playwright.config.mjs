import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4328/concordia/';

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL,
    colorScheme: 'dark',
    launchOptions: { executablePath: process.env.CONCORDIA_TEST_CHROMIUM },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4328 --strictPort',
    url: baseURL,
  },
});
