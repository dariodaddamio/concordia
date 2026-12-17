import { defineConfig } from '@playwright/test';

const port = Number(process.env.CONCORDIA_DOCS_TEST_PORT ?? 4328);
const baseURL = `http://127.0.0.1:${port}/concordia/`;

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
    command: `node ./node_modules/astro/bin/astro.mjs preview --host 127.0.0.1 --port ${port} --strictPort --ignore-lock`,
    url: baseURL,
  },
});
