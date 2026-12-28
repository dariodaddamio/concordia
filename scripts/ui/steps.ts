/// <reference lib="dom" />
// oxlint-disable effecttsgo/global-timers -- they run in the page, where there is no Effect.
// The steps `vp run ui` takes: what each one reads and does on the page.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { ConsoleMessage, Locator, Page, Request } from "playwright-core";
import sharp from "sharp";

import { browserCall, languageEntry, storeLanguage, uiFolder, UiError, type App } from "./app.ts";

export const STEP_HELP = `Steps, each one quoted argument, taken in order:
  shot [name] [=> target]     picture of the page, or of one element
  tree [target]               the page as text, with a ref such as e12 for each element
  click | doubleclick | rightclick | hover <target>
  fill <target> => <text>     replace what a field holds
  type <text>                 type where the cursor is
  press <key>                 Enter, Escape, Control+K, ...
  drag <target> => <target>
  scroll [target] => <pixels> down, or up when negative
  wait <target> | wait gone <target> | wait <milliseconds>
  go <path>                   such as /settings/general
  reload
  size <width>x<height>, theme light|dark, language <code>
  compare <name> <name>       two pictures side by side, and how much differs
  errors                      every console error since the start
  icons [pixels]              icons that sit off the middle of the text beside them, by more than 1

A target is a ref from the last tree, a role with a name (button "Send"), a CSS selector after
css=, or the text or label of something visible.`;

type Verb = (session: Session, rest: string) => Effect.Effect<string | void, UiError, Services>;
type Services = FileSystem.FileSystem | Path.Path;

export interface Session {
  readonly app: App;
  /** Console errors, failed requests and uncaught exceptions, oldest first. */
  readonly errors: Array<string>;
  /** How many of them were already shown after a step. */
  shown: number;
  /** Modules, pictures and answers the page still waits for. */
  readonly loading: Set<Request>;
}

const fail = (message: string) => new UiError({ message });
const onPage = <A>(session: Session, call: (page: Page) => Promise<A>) =>
  Effect.suspend(() => browserCall("page", () => call(session.app.page)));

/**
 * Compares the middle of each small icon with the middle of the text right beside it: its first
 * line, or the whole block for an icon that belongs to two lines. Text is measured from the
 * baseline to the top of its capitals, because the box around it is not even about its letters.
 * Runs in the page.
 */
const findCrookedIcons = (tolerance: number) => {
  const canvas = document.createElement("canvas").getContext("2d")!;
  const fonts = new Map<
    string,
    { readonly height: number; readonly ascent: number; readonly capitals: number }
  >();
  /** A line's box, how far the baseline is below its top, and how tall its capitals are. */
  const measureFont = (style: CSSStyleDeclaration) => {
    const key = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const known = fonts.get(key);
    if (known) return known;
    const probe = document.createElement("span");
    probe.style.cssText = `position:fixed;top:0;left:0;white-space:nowrap;line-height:normal;font:${key}`;
    probe.innerHTML = "H<i style='display:inline-block;width:0;height:0'></i>";
    document.body.append(probe);
    const letter = document.createRange();
    letter.selectNodeContents(probe.firstChild!);
    const { top, height } = letter.getBoundingClientRect();
    const ascent = probe.lastElementChild!.getBoundingClientRect().bottom - top;
    probe.remove();
    // At 100 times the size, where capitals are not rounded to whole pixels.
    canvas.font = `${style.fontWeight} ${Number.parseFloat(style.fontSize) * 100}px ${style.fontFamily}`;
    const font = {
      height,
      ascent,
      capitals: canvas.measureText("H").actualBoundingBoxAscent / 100,
    };
    fonts.set(key, font);
    return font;
  };
  interface Line {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
    /** Between it and the icon, from left to right. */
    readonly gap: number;
  }
  const seen = { opacityProperty: true, visibilityProperty: true };
  const textBeside = (icon: Element, box: DOMRect) => {
    for (
      let around = icon.parentElement, up = 0;
      around && up < 4;
      around = around.parentElement, up += 1
    ) {
      const all: Array<Line> = [];
      const walker = document.createTreeWalker(around, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!node.textContent?.trim() || !parent || parent.closest("svg")) continue;
        // Text only screen readers get is one pixel large.
        const { width, height } = parent.getBoundingClientRect();
        if (width <= 1 || height <= 1 || !parent.checkVisibility(seen)) continue;
        // A name without room can sit outside the box right around it that cuts it off.
        const frames: Array<DOMRect> = [];
        for (let frame = parent, count = 0; frame.parentElement && count < 4; count += 1) {
          if (/hidden|clip/.test(getComputedStyle(frame).overflowY)) {
            frames.push(frame.getBoundingClientRect());
          }
          frame = frame.parentElement;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          const gap = Math.max(rect.left - box.right, box.left - rect.right);
          if (rect.width === 0) continue;
          const middle = (rect.top + rect.bottom) / 2;
          if (frames.some((frame) => middle < frame.top || middle > frame.bottom)) continue;
          const font = measureFont(getComputedStyle(parent));
          // A map or a preview can draw its text larger or smaller.
          const scale = rect.height / font.height;
          const bottom = rect.top + font.ascent * scale;
          const top = bottom - font.capitals * scale;
          all.push({ top, bottom, left: rect.left, right: rect.right, gap });
        }
      }
      let lines = all.filter(
        ({ top, bottom, gap }) => gap > -1 && gap < 20 && bottom > box.top && top < box.bottom,
      );
      // The rest of a paragraph the icon belongs to, above and below it.
      for (let count = 0; count < lines.length;) {
        count = lines.length;
        const top = Math.min(...lines.map((line) => line.top)) - 16;
        const bottom = Math.max(...lines.map((line) => line.bottom)) + 16;
        const left = Math.min(...lines.map((line) => line.left));
        const right = Math.max(...lines.map((line) => line.right));
        lines = all.filter(
          (line) =>
            line.gap > -1 &&
            line.bottom > top &&
            line.top < bottom &&
            line.left <= right + 1 &&
            line.right >= left - 1,
        );
      }
      if (lines.length > 0) return { around, lines: lines.toSorted((x, y) => x.top - y.top) };
    }
    return null;
  };
  const found = new Map<string, number>();
  for (const icon of document.querySelectorAll("svg, img")) {
    const box = icon.getBoundingClientRect();
    // Below 10 px it is a mark on the corner of another icon.
    if (box.height < 10 || box.height > 28 || Math.abs(box.width - box.height) > 8) continue;
    if (!icon.checkVisibility(seen)) continue;
    if (icon.parentElement?.closest("svg")) continue;
    const text = textBeside(icon, box);
    if (text === null) continue;
    const own = (box.top + box.bottom) / 2;
    const top = text.lines[0]!;
    // Words of several sizes can share the first line; the nearest one counts.
    const first = text.lines
      .filter((line) => line.top < top.bottom)
      .toSorted((x, y) => x.gap - y.gap)[0]!;
    const bottom = Math.max(...text.lines.map((line) => line.bottom));
    const off = [(first.top + first.bottom) / 2, (top.top + bottom) / 2]
      .map((target) => own - target)
      .toSorted((x, y) => Math.abs(x) - Math.abs(y))[0]!;
    if (Math.abs(off) <= tolerance) continue;
    const label = (text.around.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
    const name = (icon.getAttribute("class") ?? "").replace(/\s+/g, " ").slice(0, 70);
    const line = `${Math.abs(off).toFixed(1)}px too ${off < 0 ? "high" : "low"}  "${label}"  [${name}]  in <${text.around.tagName.toLowerCase()} class="${(text.around.getAttribute("class") ?? "").slice(0, 90)}">`;
    found.set(line, (found.get(line) ?? 0) + 1);
  }
  return [...found].map(([line, times]) => (times > 1 ? `${line}  x${times}` : line));
};

/** Records what goes wrong from now on. */
export const watchErrors = (app: App): Session => {
  const session: Session = { app, errors: [], shown: 0, loading: new Set() };
  const add = (error: string) => session.errors.push(error.slice(0, 1_000));
  app.page.on("console", (message: ConsoleMessage) => {
    if (message.type() !== "error") return;
    const { url, lineNumber } = message.location();
    add(`${message.text()}${url ? ` (${url.replace(app.origin, "")}:${lineNumber})` : ""}`);
  });
  app.page.on("pageerror", (error) => add(`Uncaught ${error.stack ?? error.message}`));
  app.page.on("request", (request) => session.loading.add(request));
  const loaded = (request: Request) => session.loading.delete(request);
  app.page.on("requestfinished", loaded);
  app.page.on("requestfailed", loaded);
  // A reload drops what the old page waited for without a word.
  app.page.on("domcontentloaded", () => session.loading.clear());
  return session;
};

/** Until nothing on the page has changed for a moment; a chat that streams never gets there. */
const quiet = (page: Page) =>
  page.evaluate(
    ({ calmFor, longest }) =>
      new Promise<void>((resolve) => {
        const done = () => {
          observer.disconnect();
          clearTimeout(end);
          clearTimeout(calm);
          resolve();
        };
        const observer = new MutationObserver(() => {
          clearTimeout(calm);
          calm = setTimeout(done, calmFor);
        });
        let calm = setTimeout(done, calmFor);
        const end = setTimeout(done, longest);
        observer.observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
      }),
    { calmFor: 200, longest: 1_500 },
  );

/** Until the page is quiet with everything it asked for, or a few seconds went by. */
const settle = async (session: Session) => {
  for (let round = 0; round < 4; round++) {
    await quiet(session.app.page);
    if (session.loading.size === 0) return;
  }
};

/** The app shows itself in place of its splash screen. */
export const waitForApp = (session: Session) =>
  onPage(session, async (page) => {
    await page.waitForFunction(
      () =>
        document.querySelector("#boot-shell") === null &&
        (document.querySelector("#root")?.textContent ?? "") !== "",
      null,
      { timeout: 90_000 },
    );
    await settle(session);
  });

const ROLE = /^([a-z]+) "(.*)"$/s;

/** The one visible element a target names. */
const find = Effect.fn("ui.find")(function* (session: Session, target: string) {
  const { page } = session.app;
  if (target === "") return yield* fail("This step needs a target.");
  if (/^(f\d+)?e\d+$/.test(target)) {
    const locator = page.locator(`aria-ref=${target}`);
    if ((yield* onPage(session, () => locator.count())) === 1) return locator;
    return yield* fail(`${target} is not on the page any more. Take a new tree.`);
  }
  const role = ROLE.exec(target);
  const candidates: ReadonlyArray<Locator> = target.startsWith("css=")
    ? [page.locator(target)]
    : role
      ? [true, false].map((exact) =>
          page.getByRole(role[1] as Parameters<Page["getByRole"]>[0], { name: role[2]!, exact }),
        )
      : [
          ...(["button", "link", "tab", "menuitem", "option", "checkbox", "switch"] as const).map(
            (kind) => page.getByRole(kind, { name: target, exact: true }),
          ),
          page.getByLabel(target, { exact: true }),
          page.getByPlaceholder(target, { exact: true }),
          page.getByText(target, { exact: true }),
          page.getByLabel(target),
          page.getByText(target),
        ];
  for (const candidate of candidates) {
    const visible = candidate.filter({ visible: true });
    const count = yield* onPage(session, () => visible.count());
    if (count === 1) return visible;
    if (count > 1) {
      return yield* fail(`${count} visible elements match "${target}". Use a ref from tree.`);
    }
  }
  return yield* fail(`Nothing visible matches "${target}".`);
});

const act = (session: Session, target: string, call: (element: Locator) => Promise<void>) =>
  Effect.flatMap(find(session, target), (element) =>
    onPage(session, async () => {
      await call(element);
      await settle(session);
    }),
  );

/** `left => right`; without the arrow everything is on the left. */
const halves = (rest: string): readonly [string, string | undefined] => {
  const at = rest.indexOf("=>");
  return at < 0 ? [rest, undefined] : [rest.slice(0, at).trim(), rest.slice(at + 2).trim()];
};

const pictureFile = Effect.fn("ui.pictureFile")(function* (name: string) {
  if (!/^[\w.-]+$/.test(name)) {
    return yield* fail(`"${name}" cannot name a picture: use letters, digits, - and _.`);
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(yield* uiFolder, "pictures");
  yield* fs
    .makeDirectory(folder, { recursive: true })
    .pipe(Effect.mapError((e) => fail(e.message)));
  return path.join(folder, `${name.replace(/\.png$/, "")}.png`);
});

const middle = Effect.fn("ui.middle")(function* (
  session: Session,
  target: string,
  scroll: "scroll" | "stay" = "scroll",
) {
  const element = yield* find(session, target);
  const box = yield* onPage(session, async () => {
    if (scroll === "scroll") await element.scrollIntoViewIfNeeded();
    return element.boundingBox();
  });
  const size = session.app.page.viewportSize() ?? { width: Infinity, height: Infinity };
  if (box === null) return yield* fail(`"${target}" has no place on the page.`);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  if (point.x < 0 || point.y < 0 || point.x >= size.width || point.y >= size.height) {
    return yield* fail(
      `The middle of "${target}" is outside the page. Scroll or use a larger size.`,
    );
  }
  return point;
});

const readPixels = (file: string): Promise<Raw> =>
  sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

const compare = Effect.fn("ui.compare")(function* (first: string, second: string) {
  const files = [yield* pictureFile(first), yield* pictureFile(second)] as const;
  const out = yield* pictureFile(`${first}-${second}`);
  const text = yield* Effect.tryPromise({
    try: async () => {
      const [a, b] = await Promise.all([readPixels(files[0]), readPixels(files[1])]);
      const gap = 24;
      await sharp({
        create: {
          width: a.info.width + gap + b.info.width,
          height: Math.max(a.info.height, b.info.height),
          channels: 4,
          background: "#ff00ff",
        },
      })
        .composite([
          { input: files[0], left: 0, top: 0 },
          { input: files[1], left: a.info.width + gap, top: 0 },
        ])
        .png()
        .toFile(out);
      return difference(a, b);
    },
    catch: (cause) => fail(`compare: ${cause instanceof Error ? cause.message : String(cause)}`),
  });
  return `${out} (${first} left, ${second} right; ${text})`;
});

interface Raw {
  readonly data: Buffer;
  readonly info: { readonly width: number; readonly height: number };
}

const difference = (a: Raw, b: Raw) => {
  const { width, height } = a.info;
  if (width !== b.info.width || height !== b.info.height) {
    return `sizes differ: ${width}x${height} and ${b.info.width}x${b.info.height}`;
  }
  let count = 0;
  let [left, top, right, bottom] = [width, height, 0, 0];
  for (let index = 0; index < a.data.length; index += 4) {
    if (a.data.readUInt32LE(index) === b.data.readUInt32LE(index)) continue;
    count++;
    const x = (index / 4) % width;
    const y = Math.floor(index / 4 / width);
    [left, top] = [Math.min(left, x), Math.min(top, y)];
    [right, bottom] = [Math.max(right, x), Math.max(bottom, y)];
  }
  if (count === 0) return "no pixel differs";
  const share = ((count / (width * height)) * 100).toFixed(2);
  return `${share}% of pixels differ, all within x ${left}-${right}, y ${top}-${bottom}`;
};

export const parseSize = (text: string) => {
  const size = /^(\d{2,4})x(\d{2,4})$/.exec(text);
  return size === null ? undefined : { width: Number(size[1]), height: Number(size[2]) };
};

const reload = (session: Session) =>
  onPage(session, (page) => page.reload({ waitUntil: "commit" })).pipe(
    Effect.andThen(waitForApp(session)),
  );

const go = Effect.fn("ui.go")(function* (session: Session, path: string) {
  if (!path.startsWith("/")) return yield* fail("go needs a path that starts with /.");
  // The app's router listens to this, so the page keeps its modules and its connection.
  yield* onPage(session, async (page) => {
    await page.evaluate((to) => history.pushState(null, "", to), path);
    await settle(session);
  });
});

/** Without the boxes that only hold other elements: about half of the lines. */
export const withoutWrappers = (tree: string) => {
  const kept: Array<string> = [];
  const wrappers: Array<number> = [];
  for (const line of tree.split("\n")) {
    const indent = line.search(/\S/);
    while (wrappers.length > 0 && wrappers.at(-1)! >= indent) wrappers.pop();
    if (/^\s*- generic(?: \[ref=\w+\])?:?$/.test(line)) wrappers.push(indent);
    else kept.push(line.slice(wrappers.length * 2));
  }
  return kept.join("\n");
};

const VERBS: Record<string, Verb> = {
  shot: Effect.fn("ui.shot")(function* (session, rest) {
    const [name, target] = halves(rest);
    const file = yield* pictureFile(name || "page");
    const options = { path: file, animations: "disabled" } as const;
    if (target === undefined) yield* onPage(session, (page) => page.screenshot(options));
    else {
      const element = yield* find(session, target);
      yield* onPage(session, () => element.screenshot(options));
    }
    return file;
  }),
  tree: Effect.fn("ui.tree")(function* (session, rest) {
    const element = rest === "" ? session.app.page : yield* find(session, rest);
    return withoutWrappers(yield* onPage(session, () => element.ariaSnapshot({ mode: "ai" })));
  }),
  click: (session, rest) => act(session, rest, (element) => element.click()),
  doubleclick: (session, rest) => act(session, rest, (element) => element.dblclick()),
  rightclick: (session, rest) =>
    act(session, rest, (element) => element.click({ button: "right" })),
  hover: (session, rest) => act(session, rest, (element) => element.hover()),
  fill: Effect.fn("ui.fill")(function* (session, rest) {
    const [target, text] = halves(rest);
    if (text === undefined) return yield* fail("fill needs <target> => <text>.");
    yield* act(session, target, (element) => element.fill(text));
  }),
  type: (session, rest) =>
    onPage(session, async (page) => {
      await page.keyboard.type(rest);
      await settle(session);
    }),
  press: (session, rest) =>
    onPage(session, async (page) => {
      await page.keyboard.press(rest);
      await settle(session);
    }),
  drag: Effect.fn("ui.drag")(function* (session, rest) {
    const [from, to] = halves(rest);
    if (to === undefined) return yield* fail("drag needs <target> => <target>.");
    // Scrolling to one can move the other, so both places are read after the last scroll.
    yield* middle(session, to);
    yield* middle(session, from);
    const end = yield* middle(session, to, "stay");
    const start = yield* middle(session, from, "stay");
    yield* onPage(session, async ({ mouse }) => {
      await mouse.move(start.x, start.y);
      await mouse.down();
      try {
        // Drag code starts after the first few pixels and follows the moves between.
        await mouse.move(end.x, end.y, { steps: 12 });
        // It shows where the element would land a frame later, and drops it there.
        await new Promise((resolve) => setTimeout(resolve, 100));
      } finally {
        await mouse.up();
      }
      await settle(session);
    });
  }),
  scroll: Effect.fn("ui.scroll")(function* (session, rest) {
    const [target, pixels] = halves(rest);
    const distance = Number(pixels ?? Number.NaN);
    if (!Number.isFinite(distance)) return yield* fail("scroll needs [target] => <pixels>.");
    const size = session.app.page.viewportSize() ?? { width: 0, height: 0 };
    const at =
      target === "" ? { x: size.width / 2, y: size.height / 2 } : yield* middle(session, target);
    yield* onPage(session, async (page) => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(0, distance);
      await settle(session);
    });
  }),
  wait: Effect.fn("ui.wait")(function* (session, rest) {
    if (/^\d+$/.test(rest)) return yield* Effect.sleep(Math.min(Number(rest), 60_000));
    const gone = rest.startsWith("gone ");
    const target = gone ? rest.slice(5) : rest;
    const there = find(session, target).pipe(
      Effect.as(true),
      Effect.catch((error) => Effect.succeed(error.message.includes("visible elements match"))),
    );
    const deadline = 30_000 / 100;
    for (let attempt = 0; attempt < deadline; attempt++) {
      if ((yield* there) !== gone) return;
      yield* Effect.sleep(100);
    }
    return yield* fail(`"${target}" is ${gone ? "still" : "not"} there after 30 seconds.`);
  }),
  go,
  reload,
  size: Effect.fn("ui.size")(function* (session, rest) {
    const size = parseSize(rest);
    if (size === undefined) return yield* fail("size needs <width>x<height>, such as 390x844.");
    yield* onPage(session, async (page) => {
      await page.setViewportSize(size);
      await settle(session);
    });
  }),
  theme: Effect.fn("ui.theme")(function* (session, rest) {
    if (rest !== "light" && rest !== "dark") return yield* fail("theme is light or dark.");
    yield* onPage(session, async (page) => {
      await page.emulateMedia({ colorScheme: rest });
      await settle(session);
    });
  }),
  language: Effect.fn("ui.language")(function* (session, rest) {
    yield* onPage(session, (page) => page.evaluate(storeLanguage, languageEntry(rest)));
    yield* reload(session);
  }),
  compare: Effect.fn("ui.compareStep")(function* (_session, rest) {
    const [first, second] = rest.split(/\s+/);
    if (!first || !second) return yield* fail("compare needs the names of two pictures.");
    return yield* compare(first, second);
  }),
  icons: (session, rest) =>
    onPage(session, (page) => page.evaluate(findCrookedIcons, Number(rest) || 1)).pipe(
      Effect.map((found) => (found.length === 0 ? "Every icon sits right." : found.join("\n"))),
    ),
  errors: (session) =>
    Effect.sync(() => {
      session.shown = session.errors.length;
      return session.errors.length === 0 ? "No errors." : session.errors.join("\n");
    }),
};

const split = (step: string): readonly [string, string] => {
  const text = step.trim();
  const at = text.search(/\s/);
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at).trim()];
};

/** The first step that is not one, before an app is started for nothing. */
export const unknownStep = (steps: ReadonlyArray<string>) =>
  steps.find((step) => !Object.hasOwn(VERBS, split(step)[0]));

export const StepsResult = Schema.Struct({ ok: Schema.Boolean, output: Schema.String });
export type StepsResult = typeof StepsResult.Type;

/** Takes the steps in order and stops at the first that fails, with a picture of that moment. */
export const takeSteps = Effect.fn("ui.takeSteps")(function* (
  session: Session,
  steps: ReadonlyArray<string>,
) {
  const lines: Array<string> = [];
  let ok = true;
  for (const step of steps) {
    const [verb, rest] = split(step);
    const result = yield* VERBS[verb]!(session, rest).pipe(Effect.result);
    if (result._tag === "Success") {
      if (typeof result.success === "string") lines.push(result.success);
      continue;
    }
    ok = false;
    lines.push(`FAILED: ${step}\n${result.failure.message}`);
    const picture = yield* VERBS.shot!(session, "failed").pipe(Effect.option);
    if (picture._tag === "Some") lines.push(`The page at that moment: ${picture.value}`);
    break;
  }
  const fresh = session.errors.slice(session.shown);
  session.shown = session.errors.length;
  if (fresh.length > 0) lines.push(`New errors in the console:\n${fresh.join("\n")}`);
  return { ok, output: lines.join("\n") } satisfies StepsResult;
});
