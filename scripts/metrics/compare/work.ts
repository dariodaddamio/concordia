// Part 3 of the list in README.md: how many steps a person takes, and how long the app does. Each
// app goes its shortest way found in its docs, its code and its screens. A scenario ends only when
// its goal is reached: in the agent's log, or in text that has been visible in the window.
// oxlint-disable effecttsgo/global-fetch -- plain promises, see app.ts.
import type { Browser } from "playwright-core";

import { accountSettings, codexLog } from "./accounts.ts";
import { App, createHome, logged, paths, type Settings, type Side, wait, wallNow } from "./app.ts";
import type { Numbers } from "./measure.ts";
import { Window } from "./window.ts";

/** Text drawn inside the window right now, so scrolled-away and hidden text does not count. */
const VISIBLE = `(() => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const seen = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.data.trim() || !node.parentElement.checkVisibility({ opacityProperty: true })) continue;
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    const [x, y] = [box.x + Math.min(box.width / 2, 40), box.y + box.height / 2];
    if (box.width === 0 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const top = document.elementFromPoint(x, y);
    if (top && (node.parentElement.contains(top) || top.contains(node.parentElement))) seen.push(node.data);
  }
  return seen.join("\\n");
})()`;

interface Scene {
  readonly app: App;
  readonly window: Window;
  readonly ids: Record<string, string>;
  readonly concordia: boolean;
  /** Counts one step of the person and takes it. */
  step(act: () => Promise<unknown>): Promise<void>;
  shot(label: string): Promise<void>;
  start(
    title: string,
    message: string,
    options?: { codex?: boolean; waits?: boolean },
  ): Promise<string>;
}

export const SUBJECTS = [
  "Read dates in both formats",
  "Skip empty rows",
  "Keep the column order",
  "Name the broken line in errors",
  "Write large files in parts",
  "Cover the export with tests",
];

interface Scenario {
  readonly settings?: (home: string) => Settings;
  /** Prepares the moment, then returns when the event happened and when the goal was reached. */
  readonly play: (scene: Scene) => Promise<{ readonly from: number; readonly to: number }>;
}

async function untilSeen(
  window: Window,
  wanted: ReadonlyArray<string>,
  seen = new Set<string>(),
  ms = 5_000,
) {
  const until = wallNow() + ms;
  for (;;) {
    const text = await window.read<string>(VISIBLE);
    for (const word of wanted) if (text.includes(word)) seen.add(word);
    if (seen.size >= wanted.length) return true;
    if (wallNow() > until) return false;
    await wait(16);
  }
}

const button = (window: Window, name: string | RegExp) =>
  window.page
    .getByRole("button", { name, ...(typeof name === "string" ? { exact: true } : {}) })
    .first();

const scenarios: Record<string, Scenario> = {
  limit: {
    settings: (home) => accountSettings(home, { runsOut: true }),
    async play({ app, window, start, step, concordia, shot }) {
      await start("Fix the parser", "Fix the parser", { codex: true });
      await window.open("Fix the parser");
      const limit = await logged(
        codexLog(app.home),
        (entry) => entry.event === "limit",
        "the limit",
      );
      if (!concordia) {
        const { page } = window;
        await page.getByText("Usage limit reached").waitFor();
        await shot("limit");
        // T3 Code offers to wait. Its shortest way to the other account is the model picker, the
        // account's name in its search, then Resume, which needs no new message.
        await step(() => page.keyboard.press("ControlOrMeta+Shift+m"));
        await step(async () => {
          await page.keyboard.type("personal", { delay: 20 });
          await page
            .getByRole("option", { name: /Personal/ })
            .or(page.getByText("GPT-6 Luna"))
            .first()
            .waitFor();
          await page.keyboard.press("Enter");
        });
        await step(() => button(window, /^Resume (thread|chat)$/).click());
      }
      const next = await logged(
        codexLog(app.home),
        (entry) =>
          entry.event === "prompt" &&
          entry.at > limit.at &&
          (entry as { account?: string }).account === "Personal",
        "the second account's agent",
      );
      await wait(800);
      await shot("done");
      return { from: limit.at, to: next.at };
    },
  },
  "away-one-turn": { play: (scene) => away(scene, [0]) },
  "away-six-turns": { play: (scene) => away(scene, [0, 1, 2, 3, 4, 5]) },
  "two-wait": {
    async play({ app, window, start, step, concordia, shot }) {
      await start("Notes", "bench:edit", { waits: true });
      await window.open("Notes");
      for (const name of ["Search", "Import", "Login"]) await start(name, "bench:stream 90");
      for (const name of ["Export", "Report"]) await start(name, "bench:question");
      await wait(4_000);
      await shot("waiting");
      const from = wallNow();
      const { page } = window;
      const answered = (count: number) =>
        logged(
          paths(app.home).agentLog,
          (() => {
            const seen = new Set<string>();
            return (entry) =>
              entry.event === "answered" &&
              entry.at > from &&
              seen.add(entry.sessionId!).size >= count;
          })(),
          `${count} answers`,
        );
      if (concordia) {
        await step(() =>
          page
            .getByRole("button", { name: /^Needs attention/ })
            .first()
            .click(),
        );
        await shot("list");
        for (const count of [1, 2]) {
          await step(() => button(window, "ISO dates").click());
          await answered(count);
        }
      } else {
        for (const [index, name] of ["Export", "Report"].entries()) {
          await step(() => window.click(name));
          const option = page
            .getByRole("button", { name: /^ISO dates/ })
            .or(page.getByRole("radio", { name: /ISO dates/ }))
            .first();
          await step(() => option.click());
          if (index === 0) await shot("question");
          await answered(index + 1);
        }
      }
      return { from, to: (await answered(2)).at };
    },
  },
  "fresh-chat": {
    // 97% of the context window is used: too long by either app's measure.
    settings: (home) => accountSettings(home, { tokens: 250_000 }),
    async play({ app, window, start, step, concordia, shot }) {
      const id = await start("Fix the parser", "Fix the parser of the import", {
        codex: true,
        waits: true,
      });
      const first = await logged(
        codexLog(app.home),
        (entry) => entry.event === "prompt",
        "the first turn",
      );
      await window.open("Fix the parser");
      await wait(2_000);
      const { page } = window;
      const from = wallNow();
      // Concordia moves the chat to a fresh session by itself. T3 Code keeps the full session, or
      // forgets everything with /clear; what carries the work over is a new chat that names the
      // old one, whose agent can then read it.
      if (!concordia) await step(() => window.newChat("one"));
      await step(async () => {
        await window.write(
          concordia ? "Go on with the second half" : "Go on with the second half of @Fix",
        );
        if (!concordia) {
          await page
            .getByRole("option", { name: /Fix the parser/ })
            .first()
            .waitFor({ timeout: 10_000 });
          await page.keyboard.press("Enter");
          await wait(200);
        }
        await page.keyboard.press("Enter");
      });
      const next = await logged(
        codexLog(app.home),
        (entry) => entry.event === "prompt" && entry.at > from && entry.text !== first.text,
        "the next message",
      );
      await wait(1_500);
      await shot("after");
      if (next.sessionId === first.sessionId)
        throw new Error("the chat went on in its full session");
      const full = (next as { full?: string }).full ?? "";
      if (!full.includes("parser of the import") && !full.includes(id))
        throw new Error("the fresh session does not know the task");
      return { from: await window.read<number>("window.__compare.enter"), to: next.at };
    },
  },
  "all-accounts": {
    settings: (home) => accountSettings(home),
    async play({ app, window, start, step, shot }) {
      await start("Fix the parser", "Fix the parser", { codex: true, waits: true });
      const { page } = window;
      // Both apps ask once whether they may read usage. That is setup, not a step of every look.
      await page.goto(`${app.origin}/usage`);
      // The question names the accounts found so far and comes back for later ones, so it is
      // answered until all three stand there and it has stayed away for two seconds.
      const allow = button(window, "Allow");
      for (let quietSince = wallNow(); wallNow() - quietSince < 2_000; await wait(100)) {
        const asked = await allow.isVisible();
        // Disabled while an answer is being saved, and gone right after.
        if (asked) await allow.click({ timeout: 500 }).catch(() => {});
        if (asked || !(await untilSeen(window, ["Work", "Personal", "Studio"], new Set(), 100))) {
          quietSince = wallNow();
        }
      }
      await window.open("Fix the parser");
      await wait(2_000);
      const usage = page
        .getByRole("button", { name: "Usage", exact: true })
        .or(page.getByRole("link", { name: "Usage", exact: true }));
      await step(() => usage.first().click());
      const from = await window.read<number>("window.__compare.click");
      if (!(await untilSeen(window, ["Work", "Personal", "Studio"])))
        throw new Error("an account is missing");
      const to = wallNow();
      await wait(1_000);
      await shot("accounts");
      return { from, to };
    },
  },
};

async function away({ app, window, start, step, shot }: Scene, turns: ReadonlyArray<number>) {
  const id = await start("Export dates", "bench:edit", { waits: true });
  await start("Notes", "bench:edit", { waits: true });
  await window.open("Export dates");
  await wait(1_500);
  await window.click("Notes");
  await wait(1_500);
  for (const turn of turns)
    await app.cli("thread", "send", id, `bench:commit ${turn}`, "--wait", "--json");
  await app.cli("thread", "send", id, "bench:question", "--json");
  await logged(paths(app.home).agentLog, (entry) => entry.event === "asked", "the question");
  await wait(1_500);
  const wanted = [
    ...turns.map((turn) => SUBJECTS[turn]!),
    "Which date format should the export use?",
  ];
  const seen = new Set<string>();
  await step(() => window.click("Export dates"));
  const from = await window.read<number>("window.__compare.click");
  let done = await untilSeen(window, wanted, seen, 500);
  await shot("back");
  const { page } = window;
  for (let screen = 0; !done && screen < 12; screen++) {
    // One screen up is one step.
    await step(async () => {
      await page.mouse.move(820, 400);
      await page.mouse.wheel(0, -500);
    });
    done = await untilSeen(window, wanted, seen, 250);
  }
  if (!done) throw new Error(`never seen: ${wanted.filter((word) => !seen.has(word)).join(", ")}`);
  return { from, to: wallNow() };
}

export const SCENARIOS = Object.keys(scenarios);

export async function work(options: {
  readonly side: Side;
  readonly home: string;
  readonly browser: Browser;
  readonly only?: ReadonlyArray<string>;
  /** Where pictures go; none are taken without it. */
  readonly pictures?: string;
}): Promise<Numbers> {
  const { side, home, browser, pictures } = options;
  const numbers: Numbers = {};
  for (const name of options.only ?? SCENARIOS) {
    const { settings, play } = scenarios[name]!;
    createHome(home, settings);
    const app = await App.start(side, home);
    const context = await Window.context(browser, pictures ? 2 : 1);
    try {
      await app.listening();
      await app.cli("project", "add", paths(home).one);
      const known = (await (await fetch(`${app.origin}/.well-known/t3/environment`)).json()) as {
        environmentId: string;
      };
      const ids: Record<string, string> = {};
      const window = await Window.paired(
        context,
        app,
        { environmentId: known.environmentId, ids },
        false,
      );
      let steps = 0;
      const { from, to } = await play({
        app,
        window,
        ids,
        concordia: side.prefix === "CONCORDIA",
        step: async (act) => {
          steps++;
          await act();
        },
        shot: async (label) => {
          if (pictures)
            await window.page.screenshot({ path: `${pictures}/${name}-${label}-${side.name}.png` });
        },
        start: async (title, message, { codex = false, waits = false } = {}) => {
          const agent = codex ? ["codex", "gpt-6-luna"] : ["scripted", "scripted"];
          const printed = await app.started(
            paths(home).one,
            message,
            title,
            agent[0]!,
            agent[1]!,
            waits,
          );
          return (ids[title] = printed);
        },
      });
      numbers[`${name}.steps`] = steps;
      numbers[`${name}.ms`] = to - from;
    } catch (error) {
      for (const page of context.pages()) {
        await page.screenshot({ path: `${home}-failed-${name}.png` }).catch(() => {});
      }
      throw error;
    } finally {
      await context.close();
      await app.stop();
    }
  }
  return numbers;
}
