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

async function tabTo(page, control, limit = 35) {
  for (let step = 0; step < limit; step++) {
    if (await control.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(control).toBeFocused();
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
  await tabTo(page, toggle);
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.goto('install/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await contrast(page.locator('.sl-markdown-content p').first())).toBeGreaterThanOrEqual(4.5);
  const { dialog } = await openSearch(page);
  expect(await contrast(dialog.getByRole('status'))).toBeGreaterThanOrEqual(4.5);
  await tabTo(page, dialog.getByRole('button', { name: 'Close' }));
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await tabTo(page, toggle);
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
  const source = page.getByRole('link', { name: 'Concordia repository', exact: true });
  await expect(source).toBeVisible();
  const repository = await page.getByRole('link', { name: 'GitHub', exact: true }).getAttribute('href');
  await expect(source).toHaveAttribute('href', repository);
  await expect(page.getByRole('link', { name: 'Edit page', exact: true }))
    .toHaveAttribute('href', `${repository}/edit/main/site/src/content/docs/install.md`);
  await expect(page.locator('pre').filter({ hasText: 'Get-FileHash' })).toContainText(/Get-FileHash \S+\.zip -Algorithm SHA256/);
  const code = page.locator('pre').filter({ hasText: 'gh attestation verify' });
  await expect(code).toContainText(/-R \S+\/concordia/);
  await code.scrollIntoViewIfNeeded();
  await screenshot(page, 'install');
  const overflow = await code.evaluate((element) => element.scrollWidth - element.clientWidth);
  if (page.viewportSize().width === 390) {
    expect(overflow).toBeGreaterThan(0);
    await expect(code).toHaveAttribute('tabindex', '0');
    await tabTo(page, code);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => code.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  }
  await assertNoPageOverflow(page);
});

test('keyboard users can reach guides from the navigation', async ({ page }) => {
  await page.goto('./');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const drawer = page.getByRole('dialog', { name: 'Documentation menu' });
  const narrow = page.viewportSize().width < 1024;
  const sidebar = narrow ? drawer.getByRole('navigation') : page.locator('#starlight__sidebar');
  const target = sidebar.getByRole('link', { name: 'Commands', exact: true });
  if (narrow) {
    await expect(target).toBeHidden();
    await expect(menu).toBeEnabled();
    await tabTo(page, menu);
    await page.keyboard.press('Enter');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Close menu' })).toBeFocused();
    await expect(target).toBeVisible();
    expect((await target.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await screenshot(page, 'drawer');
    await page.keyboard.press('Escape');
    await expect(target).toBeHidden();
    await expect(menu).toBeFocused();
    await page.keyboard.press('Space');
  }
  await tabTo(page, target);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Commands', exact: true, level: 1 })).toBeVisible();
  if (narrow) {
    await expect(menu).toBeEnabled();
    await tabTo(page, menu);
    await page.keyboard.press('Enter');
    await expect(target).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Enter');
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();
  }
});

test('navigation remains available across the tablet breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto('./');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const drawer = page.getByRole('navigation', { name: 'Documentation', exact: true });
  await expect(menu).toBeEnabled();
  await tabTo(page, menu);
  await page.keyboard.press('Enter');
  const commands = drawer.getByRole('link', { name: 'Commands', exact: true });
  await tabTo(page, commands);
  for (const width of [320, 760, 800, 900, 1023, 799]) {
    await page.setViewportSize({ width, height: 600 });
    // Wait for the paint after resize so a delayed media-query listener cannot hide the drawer afterward.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await assertNoPageOverflow(page);
    await expect(commands).toBeFocused();
    await expect(commands).toBeInViewport();
  }
  await page.setViewportSize({ width: 1024, height: 600 });
  await expect(menu).toBeHidden();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('link', { name: 'Concordia', exact: true })).toBeFocused();
  const desktopCommands = page.locator('#starlight__sidebar').getByRole('link', { name: 'Commands' });
  await expect(desktopCommands).toBeVisible();
  await tabTo(page, desktopCommands);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Commands', exact: true, level: 1 })).toBeVisible();
});

test('404 explains the missing page and links back to docs', async ({ page }) => {
  expect((await page.goto('404.html')).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  expect((await page.goto('no-such-guide/')).status()).toBe(404);
  await expect(page.getByText('The address may have changed.', { exact: false })).toBeVisible();
  const { dialog, input } = await openSearch(page);
  await input.fill('smartscreen');
  await expect(dialog.getByRole('link', { name: 'Windows security warnings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const home = page.getByRole('link', { name: 'Documentation home' });
  await tabTo(page, home);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Concordia', exact: true, level: 1 })).toBeVisible();
});

async function openSearch(page) {
  const button = page.getByRole('button', { name: 'Search docs', exact: true });
  await expect(button).toBeEnabled();
  await tabTo(page, button);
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
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(dialog.getByRole('status')).toHaveText('Type to search the documentation.');
  await expect(results).toHaveCount(0);
  await input.fill('provider');
  await expect(dialog.getByRole('status')).toHaveText(/^\d+ results$/);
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
  await tabTo(page, install);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Install', exact: true, level: 1 })).toBeVisible();
});

for (const activation of ['keyboard', 'pointer']) {
  test(`same-page search reveals and focuses the section by ${activation}`, async ({ page }) => {
    await page.goto('install/');
    const { dialog } = await openSearch(page);
    await page.keyboard.insertText('smartscreen');
    await expect(dialog.getByRole('status')).toHaveText('1 result');
    const result = dialog.getByRole('link', { name: 'Windows security warnings', exact: true });
    if (activation === 'keyboard') {
      await tabTo(page, result);
      await page.keyboard.press('Enter');
    } else {
      await result.click();
    }
    await expect(page).toHaveURL(/\/install\/#windows-security-warnings$/);
    await expect(dialog).toBeHidden();
    const heading = page.getByRole('heading', { name: 'Windows security warnings', exact: true });
    await expect(heading).toBeInViewport();
    await expect(heading).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('main :focus')).toBeVisible();
  });
}

test('search wraps long titles with accented letters and Markdown characters', async ({ page }) => {
  const title = 'Żaneta Źrebak [draft] **Heading** <Introduction> ' + 'Łódź'.repeat(35);
  await page.route('**/pagefind/pagefind.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `export async function search() {
      return { results: [{ data: async () => (${JSON.stringify({
        url: '/install/',
        meta: { title },
        excerpt: 'Use <mark>Plan</mark> with &lt;example&gt;.',
      })}) }] };
    }`,
  }));
  await page.goto('./');
  const { dialog, input } = await openSearch(page);
  await input.fill('draft');
  const result = dialog.getByRole('link', { name: title, exact: true });
  await expect(result).toBeVisible();
  await expect(dialog.getByText('Use Plan with <example>.', { exact: true })).toBeVisible();
  expect(await contrast(result)).toBeGreaterThanOrEqual(4.5);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await assertNoPageOverflow(page);
  await tabTo(page, result);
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
  await page.unroute('**/pagefind/pagefind.js');
  await page.reload();
  const recovered = await openSearch(page);
  await recovered.input.fill('smartscreen');
  await expect(recovered.dialog.getByRole('link', { name: 'Windows security warnings' })).toBeVisible();
});
