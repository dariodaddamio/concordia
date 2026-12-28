// The window of a measured app: a headless Chromium driven with real pointer and key input, and
// the page's own clock for every moment a person would see.
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

import { type App, type Chats, logged, paths, wait } from "./app.ts";

const EDITOR = '[data-testid="composer-editor"][contenteditable="true"]';
export const WORKING =
  'button[aria-label="Stop generation"], button[aria-label="Stopping"], [data-timeline-row-id="working-indicator-row"]';

/**
 * In the page: `until` resolves with the wall-clock time at which a frame that fits was drawn.
 * It looks once per frame, and reads the clock in the task after that frame.
 */
const PROBES = `(() => {
  const wall = (at = performance.now()) => performance.timeOrigin + at;
  const compare = (window.__compare = { click: null, enter: null, keys: [] });
  addEventListener("click", (event) => (compare.click = wall(event.timeStamp)), true);
  addEventListener("keydown", (event) => {
    if (event.key === "Enter") compare.enter = wall(event.timeStamp);
    compare.key = wall(event.timeStamp);
  }, true);
  const drawn = () => new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve(wall());
    channel.port2.postMessage(0);
  });
  compare.until = (fits, ms = 60000) => new Promise((resolve, reject) => {
    const started = performance.now();
    const look = () => {
      if (fits()) return resolve(drawn());
      if (performance.now() - started > ms) return reject(new Error("never on screen: " + fits));
      requestAnimationFrame(look);
    };
    look();
  });
  compare.turnShown = (turn) => () => {
    if (document.querySelector("[data-timeline-loading]")) return false;
    for (const heading of document.querySelectorAll("[data-timeline-row-id] h3")) {
      if (!heading.textContent.endsWith("of turn " + turn)) continue;
      const box = heading.getBoundingClientRect();
      if (box.height > 0 && box.bottom > 0 && box.top < innerHeight) return true;
    }
    return false;
  };
  const editor = () => document.querySelector(${JSON.stringify(EDITOR)});
  compare.typed = () => editor()?.textContent ?? "";
  compare.working = () => document.querySelector(${JSON.stringify(WORKING)}) !== null;
})()`;

export async function launch(): Promise<Browser> {
  // Set where the pinned Chromium cannot be installed; both sides use the same one either way.
  const executablePath = process.env.COMPARE_CHROMIUM;
  return chromium.launch(executablePath === undefined ? {} : { executablePath });
}

export class Window {
  readonly page: Page;
  readonly app: App;
  readonly chats: Chats;

  constructor(page: Page, app: App, chats: Chats) {
    this.page = page;
    this.app = app;
    this.chats = chats;
  }

  static async context(browser: Browser, scale = 1): Promise<BrowserContext> {
    const context = await browser.newContext({
      viewport: { width: 1512, height: 900 },
      deviceScaleFactor: scale,
      colorScheme: "dark",
      locale: "en-US",
    });
    await context.addInitScript(PROBES);
    return context;
  }

  /** Signs the browser in once; the cookie holds for the later starts on the same address. */
  static async paired(context: BrowserContext, app: App, chats: Chats, seeded = true) {
    const page = await context.newPage();
    await page.goto(await app.pairingUrl());
    // An empty profile has no chat to list yet.
    if (seeded) await page.waitForSelector("[data-sidebar-row]", { timeout: 90_000 });
    else await page.waitForURL((url) => !url.pathname.startsWith("/pair"), { timeout: 90_000 });
    return new Window(page, app, chats);
  }

  url(name: string) {
    return `${this.app.origin}/${this.chats.environmentId}/${encodeURIComponent(this.chats.ids[name]!)}`;
  }

  async open(name: string) {
    await this.page.goto(this.url(name));
    await this.page.waitForSelector("[data-timeline-row-id]", { timeout: 60_000 });
    await this.page.waitForSelector(EDITOR);
  }

  until(fits: string) {
    return this.page.evaluate<number>(`window.__compare.until(${fits})`);
  }
  read<A>(expression: string) {
    return this.page.evaluate<A>(expression);
  }

  /** Loads a chat's address and types one letter as soon as the field exists. */
  async loadAndType(name: string) {
    await this.page.goto(this.url(name), { waitUntil: "commit" });
    for (;;) {
      await this.page.waitForSelector(EDITOR, { timeout: 90_000 });
      await this.page.locator(EDITOR).focus();
      const seen = this.until(`() => window.__compare.typed().includes("x")`);
      await this.page.keyboard.press("x");
      const at = await Promise.race([seen, wait(1_000).then(() => undefined)]);
      seen.catch(() => {});
      // A field that was replaced while loading loses the letter, as it would for a person.
      if (at !== undefined) return at;
    }
  }

  async clearField() {
    await this.page.locator(EDITOR).focus();
    await this.page.keyboard.press("ControlOrMeta+a");
    await this.page.keyboard.press("Backspace");
  }

  /** Presses the button on a sidebar row the way a hand does, and returns the click's time. */
  async click(name: string) {
    const { page } = this;
    const row = page
      .locator(`[data-sidebar-row="${this.chats.environmentId}:${this.chats.ids[name]!}"]`)
      .first();
    await row.scrollIntoViewIfNeeded();
    const box = (await row.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + Math.min(box.height / 2, 14)];
    await page.mouse.move(x + 200, y);
    await page.mouse.move(x, y, { steps: 6 });
    await wait(150);
    await page.mouse.down();
    await wait(80);
    await page.mouse.up();
  }

  /** From the click on a chat until the last turn's heading is drawn. */
  async switchTo(name: string, lastTurn: number) {
    const shown = this.until(`window.__compare.turnShown(${lastTurn})`);
    await this.click(name);
    const at = await shown;
    return at - (await this.read<number>("window.__compare.click"));
  }

  async write(text: string) {
    await this.page.locator(EDITOR).focus();
    await this.page.keyboard.type(text, { delay: 20 });
  }

  /** A fresh, empty chat in the project of the chat on screen. */
  async newChat(project: string) {
    const button = this.page.getByRole("button", {
      name: new RegExp(`^New (chat|thread) in ${project}$`),
    });
    await button.first().click();
    await this.page.waitForFunction(
      "document.querySelectorAll('[data-timeline-row-id]').length === 0",
    );
    await this.page.waitForSelector(EDITOR);
  }

  /** Sends one message and follows it to the agent and back. Times are wall-clock. */
  async turn(text: string, rest = 2_000) {
    const from = (await this.read<number>("performance.timeOrigin + performance.now()")) - 1;
    await this.write(text);
    // A person reads over what they wrote; anything the app prepares meanwhile counts for it.
    await wait(rest);
    return this.#sent(text, from, paths(this.app.home).agentLog);
  }

  /** The same for a sentence that starts with a `bench:` word, typed like a person or pasted. */
  async message(text: string, way: "typed" | "pasted", agentLog: string) {
    const { page } = this;
    const from = (await this.read<number>("performance.timeOrigin + performance.now()")) - 1;
    await page.locator(EDITOR).focus();
    if (way === "typed") await page.keyboard.type(text, { delay: 120 });
    else {
      await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
      await page.keyboard.press("ControlOrMeta+v");
    }
    await page.waitForFunction(
      (whole) =>
        (window as never as { __compare: { typed(): string } }).__compare.typed() === whole,
      text,
    );
    await wait(300);
    return this.#sent(/^bench:\w+/.exec(text)![0], from, agentLog);
  }

  async #sent(text: string, from: number, agentLog: string) {
    await this.page.keyboard.press("Enter");
    const enter = await this.read<number>("window.__compare.enter");
    const prompt = await logged(
      agentLog,
      (e) => e.event === "prompt" && e.at > from && e.text === text,
      text,
    );
    const end = await logged(
      agentLog,
      (e) => e.event === "end" && e.at > prompt.at && e.sessionId === prompt.sessionId,
      `end of ${text}`,
    );
    const idle = await this.until("() => !window.__compare.working()");
    return {
      enter,
      prompt: prompt.at,
      end: end.at,
      done: idle,
      sendMs: prompt.at - enter,
      doneMs: idle - end.at,
    };
  }

  /** The JavaScript heap after a collection, in MB. */
  async heapMB() {
    const session = await this.page.context().newCDPSession(this.page);
    await session.send("HeapProfiler.collectGarbage");
    await session.send("HeapProfiler.collectGarbage");
    const { usedSize } = await session.send("Runtime.getHeapUsage");
    await session.detach();
    return usedSize / 1048576;
  }
}
