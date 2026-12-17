import { expect, test } from '@playwright/test';

const guides = [
  ['', 'Concordia'],
  ['install/', 'Install'],
  ['quick-start/', 'Quick start'],
  ['features/', 'Features'],
  ['providers/', 'Providers'],
  ['harness-memory/', 'Harness and memory'],
  ['commands/', 'Commands'],
  ['configuration/', 'Configuration'],
  ['safety/', 'Safety'],
];

const responseProblems = new WeakMap();

test.beforeEach(({ page }, testInfo) => {
  const problems = [];
  responseProblems.set(page, problems);
  const injectedFailure = testInfo.title.startsWith('unavailable search');
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('404 (Not Found)') &&
        !(injectedFailure && message.location().url.endsWith('/pagefind.js'))) {
      problems.push(message.text());
    }
  });
  page.on('response', (response) => {
    if (response.status() < 400 || new URL(response.url()).pathname.endsWith('/no-such-guide/')) return;
    if (injectedFailure && response.status() === 503 && response.url().endsWith('/pagefind.js')) return;
    problems.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', (request) => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') {
      problems.push(`${request.failure()?.errorText} ${request.url()}`);
    }
  });
});

test.afterEach(({ page }) => {
  expect(responseProblems.get(page)).toEqual([]);
});

async function assertNoPageOverflow(page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

async function contrast(text) {
  return text.evaluate((element) => {
    const context = document.createElement('canvas').getContext('2d');
    function luminance(color) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
      const linear = [red, green, blue].map((byte) => {
        const channel = byte / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    }

    const foreground = luminance(getComputedStyle(element).color);
    for (let parent = element; parent; parent = parent.parentElement) {
      const color = getComputedStyle(parent).backgroundColor;
      if (color === 'rgba(0, 0, 0, 0)') continue;
      const background = luminance(color);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    }
    throw new Error('Could not determine the background color');
  });
}

async function screenshot(page, name) {
  if (process.env.CONCORDIA_DOCS_SHOTS) {
    await page.screenshot({ path: `${process.env.CONCORDIA_DOCS_SHOTS}/dark-${name}-${page.viewportSize().width}.png` });
  }
}

for (const [path, title] of guides) {
  test(`${title} is readable at its published path`, async ({ page }) => {
    expect((await page.goto(path || './')).status()).toBe(200);
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const body = page.locator('.sl-markdown-content');
    const paragraph = body.locator('p').first();
    await expect(paragraph).toBeVisible();
    expect(await contrast(paragraph)).toBeGreaterThanOrEqual(4.5);
    const icon = await page.locator('link[rel="shortcut icon"]').getAttribute('href');
    expect(icon).toBe('/concordia/favicon.svg');
    expect((await page.request.get(icon)).status()).toBe(200);
    await expect(page.getByRole('button', { name: 'Copy page' })).toHaveCount(0);
    await expect(body).not.toContainText(/OWNER PLACEHOLDER|Source candidate/);
    await assertNoPageOverflow(page);
    if (!path) {
      const install = body.getByRole('link', { name: 'Install Concordia' });
      expect(await contrast(install)).toBeGreaterThanOrEqual(4.5);
      await screenshot(page, 'home');
      await install.click();
      await expect(page.getByRole('heading', { name: 'Install', exact: true, level: 1 })).toBeVisible();
    }
  });
}

test('switches theme with the keyboard and keeps the choice on another page', async ({ page }) => {
  await page.goto('./');
  const toggle = page.locator('starlight-theme-black-select button');
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.goto('install/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await contrast(page.locator('.sl-markdown-content p').first())).toBeGreaterThanOrEqual(4.5);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('guides fit the viewport and long commands can be read with the keyboard', async ({ page }) => {
  for (const [path, heading, value] of [
    ['commands/', 'Behavior', '/worktree'],
    ['providers/', 'Transport', 'cursor-agent'],
  ]) {
    await page.goto(path);
    const table = page.getByRole('table');
    await expect(table.getByRole('columnheader', { name: heading, exact: true })).toBeVisible();
    await expect(table.getByRole('row').filter({ hasText: value })).toBeVisible();
    expect(await table.evaluate((element) => {
      const width = document.documentElement.clientWidth;
      return Array.from(element.querySelectorAll('td')).every((cell) => cell.getBoundingClientRect().right <= width);
    })).toBe(true);
    await assertNoPageOverflow(page);
    if (path === 'providers/') {
      await table.scrollIntoViewIfNeeded();
      await screenshot(page, 'providers');
    }
  }
  await page.goto('install/');
  const code = page.locator('pre').filter({ hasText: 'gh attestation verify' });
  await expect(code).toContainText(/-R \S+\/concordia/);
  await code.scrollIntoViewIfNeeded();
  await screenshot(page, 'install');
  const overflow = await code.evaluate((element) => element.scrollWidth - element.clientWidth);
  if (page.viewportSize().width === 390) {
    expect(overflow).toBeGreaterThan(0);
    await expect(code).toHaveAttribute('tabindex', '0');
    for (let step = 0; step < 35 && !(await code.evaluate((element) => element === document.activeElement)); step++) {
      await page.keyboard.press('Tab');
    }
    await expect(code).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => code.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  }
  await assertNoPageOverflow(page);
});

test('keyboard users can reach guides from the navigation', async ({ page }) => {
  await page.goto('./');
  const menu = page.locator('button[aria-controls="docs-mobile-navigation"]');
  const sidebar = page.locator(page.viewportSize().width < 1024 ? '#docs-mobile-navigation' : '#starlight__sidebar');
  const target = sidebar.getByRole('link', { name: 'Commands', exact: true });
  if (page.viewportSize().width === 390) {
    await expect(target).toBeHidden();
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await expect(target).toBeVisible();
    await screenshot(page, 'drawer');
    await page.keyboard.press('Escape');
    await expect(target).toBeHidden();
    await expect(menu).toBeFocused();
    await page.keyboard.press('Space');
  }
  for (let step = 0; step < 25 && !(await target.evaluate((element) => element === document.activeElement)); step++) {
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Commands', exact: true, level: 1 })).toBeVisible();
});

test('navigation remains available across the tablet breakpoint', async ({ page }) => {
  await page.goto('./');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const drawer = page.getByRole('navigation', { name: 'Documentation', exact: true });
  for (const width of [760, 800, 900, 1023]) {
    await page.setViewportSize({ width, height: 880 });
    await assertNoPageOverflow(page);
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(drawer.getByRole('link', { name: 'Commands', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  }
  await page.setViewportSize({ width: 1280, height: 880 });
  await expect(menu).toBeHidden();
  await expect(page.locator('#starlight__sidebar').getByRole('link', { name: 'Commands' })).toBeVisible();
});

test('404 explains the missing page and links back to docs', async ({ page }) => {
  expect((await page.goto('404.html')).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  expect((await page.goto('no-such-guide/')).status()).toBe(404);
  await expect(page.getByText('The address may have changed.', { exact: false })).toBeVisible();
  const home = page.getByRole('link', { name: 'Documentation home' });
  await home.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Concordia', exact: true, level: 1 })).toBeVisible();
});

async function openSearch(page) {
  const button = page.getByRole('button', { name: 'Search docs', exact: true });
  await expect(button).toBeEnabled();
  await button.focus();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search docs' });
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole('searchbox', { name: 'Search docs' });
  await expect(input).toBeFocused();
  return { button, dialog, input };
}

test('search renders zero, one and many results and opens a result via keyboard', async ({ page }) => {
  await page.goto('./');
  const { button, dialog, input } = await openSearch(page);
  await expect(input).toHaveValue('');
  await expect(dialog.getByRole('status')).toHaveText('Type to search the documentation.');
  const results = dialog.locator('ul[aria-label="Search results"] > li');
  await expect(results).toHaveCount(0);
  const odd = 'Grzegorz Brzęczyszczykiewicz-Szczebrzeszyńska [zzqvnomatch] #xyznonindexed';
  await page.keyboard.insertText(odd);
  await expect(input).toHaveValue(odd);
  await expect(dialog.getByText(/no results/i)).toBeVisible();
  await assertNoPageOverflow(page);
  await input.fill('provider');
  await expect.poll(() => results.count()).toBeGreaterThan(1);
  await screenshot(page, 'search');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  const reopened = await openSearch(page);
  await reopened.input.fill('smartscreen');
  await expect(results).toHaveCount(1);
  const install = dialog.getByRole('link', { name: 'Install', exact: true });
  await expect(install).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Windows security warnings', exact: true }))
    .toHaveAttribute('href', '/concordia/install/#windows-security-warnings');
  await page.keyboard.press('Tab');
  if (!(await install.evaluate((element) => element === document.activeElement))) await page.keyboard.press('Tab');
  await expect(install).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Install', exact: true, level: 1 })).toBeVisible();
});

test('slow search reports progress and shows results for the latest query', async ({ page }) => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  await page.route('**/pagefind/pagefind.js', async (route) => {
    await blocked;
    await route.continue();
  });
  try {
    await page.goto('./');
    const { dialog, input } = await openSearch(page);
    const loading = page.waitForRequest('**/pagefind/pagefind.js');
    await input.fill('provider');
    await loading;
    await expect(dialog.getByRole('status')).toHaveText('Searching…');
    await input.fill('smartscreen');
    release();
    await expect(dialog.getByRole('status')).toHaveText('1 result');
    await expect(dialog.getByRole('link', { name: 'Install', exact: true })).toBeVisible();
  } finally {
    release();
  }
});

test('unavailable search explains how to retry and the dialog can still close', async ({ page }) => {
  await page.route('**/pagefind/pagefind.js', (route) => route.fulfill({ status: 503 }));
  await page.goto('./');
  const { button, dialog, input } = await openSearch(page);
  await input.fill('provider');
  await expect(dialog.getByRole('status')).toHaveText('Search is unavailable. Reload the page to try again.');
  await expect(dialog.getByRole('listitem')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
});
