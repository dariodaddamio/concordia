// oxlint-disable effecttsgo/global-date -- Playwright callbacks run outside the Effect runtime.
import type { PreviewAutomationPageList } from "@concordia/contracts";
import { constVoid } from "effect/Function";
import type { BrowserContext, Frame, Locator, Page, Selectors } from "playwright-core";

import { PAGE_LIST_ENGINES } from "./PageListScript.ts";

const MAX_FRAMES = 40;
const MAX_FRAME_DEPTH = 6;
const FRAME_TIMEOUT_MS = 3_000;
const SECRETS_TIMEOUT_MS = 500;
const VERDICT_TIMEOUT_MS = 500;
const MAX_VALUE_CHARS = 600;

const registered = new WeakSet<Selectors>();

/** Must run before a browser opens its pages: Playwright gives a document the engines known by then. */
export const registerPageListEngines = (selectors: Selectors) => {
  if (registered.has(selectors)) return;
  registered.add(selectors);
  for (const [name, source] of Object.entries(PAGE_LIST_ENGINES)) {
    // Playwright's own world: the page can't change what the list reads or which element a ref names.
    selectors.register(name, source, { contentScript: true }).catch(constVoid);
  }
};

interface EngineChannel {
  readonly registerSelectorEngine: (
    params: {
      readonly selectorEngine: {
        readonly name: string;
        readonly source: string;
        readonly contentScript: boolean;
      };
    },
    options: { readonly timeout: number },
  ) => Promise<unknown>;
}

/** Playwright gives registered engines to contexts it opens, but not to one it attaches to. */
export const addPageListEngines = async (context: BrowserContext) => {
  const { _channel: channel } = context as unknown as { readonly _channel: EngineChannel };
  for (const [name, { content }] of Object.entries(PAGE_LIST_ENGINES)) {
    const selectorEngine = { name, source: content, contentScript: true };
    await channel.registerSelectorEngine({ selectorEngine }, { timeout: 0 });
  }
};

const EPOCH_SECONDS = Date.UTC(2026, 0, 1) / 1000;
let lastFrameId = 0;
/**
 * Counts up across tabs, and from the clock across restarts, so an old ref never names something in
 * a newer list or in another tab.
 */
const nextFrameId = () => {
  lastFrameId = Math.max(lastFrameId + 1, Math.floor(Date.now() / 1000) - EPOCH_SECONDS);
  return lastFrameId.toString(36);
};

export const PAGE_LIST_REF = /^([a-z\d]+)-(\d+)$/;

export const refLocator = (frame: Frame, ref: string): Locator =>
  frame.locator(`concordia-ref=${ref}`);

/** Refuses a click that would reach the element of `ref` after it became something else. */
export const guardRefClick = async (frame: Frame, ref: string, timeout: number) => {
  await frame.locator(`concordia-guard=${ref}`).textContent({ timeout });
  return {
    /** Whether the click was refused. A page that has moved on took the click. */
    refused: () =>
      frame
        .locator("concordia-guard=verdict")
        .textContent({ timeout: VERDICT_TIMEOUT_MS })
        .then(
          (json) => json === "true",
          () => false,
        ),
  };
};

interface FrameList {
  readonly title: string;
  readonly url: string;
  readonly loading: boolean;
  readonly lines: ReadonlyArray<{ readonly text: string; readonly frame?: string }>;
  readonly secrets: ReadonlyArray<string>;
  readonly firstInView: number;
  readonly notes: {
    readonly canvases: number;
    readonly pictures: number;
    readonly closed: number;
    readonly embeds: number;
    readonly cut: boolean;
    readonly gap: boolean;
    readonly blocked: boolean;
  };
  readonly viewport: PreviewAutomationPageList["viewport"];
}

export interface CapturedPageList {
  readonly title: string;
  readonly url: string;
  readonly loading: boolean;
  readonly viewport: PreviewAutomationPageList["viewport"];
  readonly firstInView: number;
  readonly omitted: ReadonlyArray<string>;
  /** Text as the page has it: the caller hides `secrets` in it. */
  readonly lines: ReadonlyArray<string>;
  readonly secrets: ReadonlyArray<string>;
  /** The frame each ref id belongs to. */
  readonly frames: ReadonlyMap<string, Frame>;
}

const readFrame = async (frame: Frame, id: string, timeout: number) => {
  const json = await frame.locator(`concordia-list=${id}`).textContent({ timeout });
  return JSON.parse(json ?? "null") as FrameList;
};

/** Lists the page and the frames a person can see in it, each frame's lines below its own line. */
export const capturePageList = async (page: Page, timeout: number): Promise<CapturedPageList> => {
  const frames = new Map<string, Frame>();
  const omitted = new Set<string>();
  const secrets: Array<string> = [];
  const counts = { canvases: 0, pictures: 0, closed: 0, embeds: 0 };
  const collect = async (
    frame: Frame,
    list: FrameList,
    depth: number,
  ): Promise<Array<{ readonly text: string; readonly inView: boolean }>> => {
    secrets.push(...list.secrets);
    for (const key of ["canvases", "pictures", "closed", "embeds"] as const) {
      counts[key] += list.notes[key];
    }
    if (list.notes.blocked) {
      omitted.add("the page behind what is open over it, blocked until that closes (full=true)");
    }
    if (list.notes.gap)
      omitted.add("parts that load only when scrolled to (scroll, then a new snapshot)");
    if (list.notes.cut) omitted.add("the end of a page too large to list (full=true)");
    const groups = await Promise.all(
      list.lines.map(async ({ text, frame: frameRef }, index) => {
        const line = { text, inView: depth === 0 && index === list.firstInView };
        if (frameRef === undefined) return [line];
        const unread = () => {
          omitted.add("a frame that did not answer (full=true)");
          return [line, { text: "  (the frame did not answer)", inView: false }];
        };
        if (depth >= MAX_FRAME_DEPTH || frames.size >= MAX_FRAMES) return unread();
        const id = nextFrameId();
        const remaining = () => Math.max(1, Math.min(FRAME_TIMEOUT_MS, deadline - Date.now()));
        try {
          await using element = await refLocator(frame, frameRef).elementHandle({
            timeout: remaining(),
          });
          const child = await element?.contentFrame();
          if (!child) return unread();
          frames.set(id, child);
          const inner = await collect(child, await readFrame(child, id, remaining()), depth + 1);
          return [line, ...inner.map((each) => ({ ...each, text: `  ${each.text}` }))];
        } catch {
          return unread();
        }
      }),
    );
    return groups.flat();
  };
  const deadline = Date.now() + timeout;
  const id = nextFrameId();
  const main = page.mainFrame();
  frames.set(id, main);
  const list = await readFrame(main, id, timeout);
  const lines = await collect(main, list, 0);
  const drawn = counts.canvases + counts.pictures;
  if (drawn > 0) {
    omitted.add(
      `what ${drawn} ${drawn === 1 ? "canvas or picture shows" : "canvases or pictures show"} (includeImage=true)`,
    );
  }
  if (counts.closed + counts.embeds > 0) {
    omitted.add("content the page keeps closed, such as an embedded document (includeImage=true)");
  }
  return {
    title: list.title,
    url: list.url,
    loading: list.loading,
    viewport: list.viewport,
    firstInView: Math.max(
      0,
      lines.findIndex((line) => line.inView),
    ),
    omitted: [...omitted],
    lines: lines.map((line) => line.text),
    secrets,
    frames,
  };
};

/** Values of secret fields in every frame, also hidden ones. A frame that is gone or busy has no say. */
export const readSecrets = async (page: Page) => {
  const values = await Promise.all(
    page.frames().map((frame) =>
      frame
        .locator("concordia-list=secrets")
        .textContent({ timeout: SECRETS_TIMEOUT_MS })
        .then(
          (json) => JSON.parse(json ?? "[]") as ReadonlyArray<string>,
          () => [],
        ),
    ),
  );
  return values.flat();
};

const MAX_LINE_CHARS = 2_000;

/** Agents page through whole lines, so a long paragraph becomes several. */
export const splitLongLine = (line: string): ReadonlyArray<string> => {
  const parts: Array<string> = [];
  let rest = line;
  while (rest.length > MAX_LINE_CHARS) {
    const space = rest.lastIndexOf(" ", MAX_LINE_CHARS);
    const at = space > MAX_LINE_CHARS / 2 ? space : MAX_LINE_CHARS;
    // Never inside a surrogate pair.
    const end = /[\uD800-\uDBFF]/.test(rest[at - 1] ?? "") ? at - 1 : at;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return [...parts, rest];
};

/** Cut only after secrets were hidden, so a cut never leaves the start of one. */
export const cutValues = (line: string) =>
  line.replace(/\u0001([^\u0002]*)\u0002/g, (_match, value: string) =>
    value.length > MAX_VALUE_CHARS
      ? `${value.slice(0, MAX_VALUE_CHARS).replace(/[\uD800-\uDBFF]$/, "")}… (cut, use full=true)`
      : value,
  );
