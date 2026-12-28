// Parts 1 and 2 of the list in README.md: what one run of one app measures.
import type { Browser, BrowserContext } from "playwright-core";

import { App, type Plan, paths, restore, type Side, wait, wallNow } from "./app.ts";
import { Window } from "./window.ts";

/** One run's numbers by the ids of the list. */
export type Numbers = Record<string, number>;

export interface Size {
  readonly longTurns: number;
  readonly repeats: number;
  readonly keys: number;
  readonly idleSeconds: number;
  readonly settleSeconds: number;
  readonly hourTurns: number;
  /** The long stretch of nobody doing anything after the turns of `hourTurns`. */
  readonly longIdleSeconds: number;
}
export const FULL: Size = {
  longTurns: 100,
  repeats: 5,
  keys: 30,
  idleSeconds: 60,
  settleSeconds: 30,
  hourTurns: 60,
  longIdleSeconds: 600,
};
export const SHORT: Size = {
  longTurns: 25,
  repeats: 3,
  keys: 15,
  idleSeconds: 15,
  settleSeconds: 5,
  hourTurns: 8,
  longIdleSeconds: 30,
};
/** Idle begins once agents nobody used for two minutes are closed and the machine may sleep. */
const GUARD: Size = {
  ...SHORT,
  idleSeconds: 150,
  settleSeconds: 160,
  hourTurns: 0,
  longIdleSeconds: 0,
};

/**
 * The most a later message and an idle minute may start, ask and write, by the ids of `cost`.
 * Counts do not depend on the machine's speed. The window asks for some of a turn's once or twice,
 * hence the room there; what a person waits for, `wait`, barely moves.
 */
const LIMITS: Numbers = {
  "processes-wait-1.1-chat": 0,
  "processes-wait-14.1-chat": 0,
  "database-wait-1.1-chat": 115,
  "database-wait-14.1-chat": 125,
  "processes-turn-1.1-chat": 18,
  "processes-turn-14.1-chat": 27,
  "database-turn-1.1-chat": 480,
  "database-turn-14.1-chat": 490,
  "processes-idle.1-chat": 0,
  "database-idle.1-chat": 45,
  "written-idle.1-chat": 40,
};

const PAIR = { a: 10, b: 12 };
const eight = Array.from({ length: 8 }, (_, index) => ({
  name: `Chat ${index + 1}`,
  project: index % 2 === 0 ? ("one" as const) : ("many" as const),
  turns: 2,
}));

/** The seeded homes: what chats each holds before a run. */
export const HOMES = (size: Size): Readonly<Record<string, ReadonlyArray<Plan>>> => ({
  waiting: [
    { name: "Long", project: "one", turns: size.longTurns },
    { name: "Chat A", project: "one", turns: PAIR.a },
    { name: "Chat B", project: "one", turns: PAIR.b },
    { name: "Many", project: "many", turns: 2 },
    { name: "Busy", project: "one", turns: 1 },
  ],
  one: [{ name: "Chat 1", project: "one", turns: 2 }],
  many: [{ name: "Chat 1", project: "many", turns: 2 }],
  eight,
  codex: ["Chat A", "Chat B", "Busy"].map((name) => ({
    name,
    project: "one",
    turns: 2,
    codex: true,
  })),
});

const middle = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b);
  const at = sorted.length >> 1;
  return sorted.length % 2 ? sorted[at]! : (sorted[at - 1]! + sorted[at]!) / 2;
};

interface Run {
  readonly side: Side;
  readonly home: string;
  readonly saved: string;
  readonly browser: Browser;
  readonly size: Size;
}

/** Starts the program three times on a profile that was used before, and leaves the last one on. */
async function starts({ side, home, saved }: Run, context: BrowserContext) {
  const chats = restore(saved, home);
  let app = await App.start(side, home);
  try {
    await app.listening();
    const { page } = await Window.paired(context, app, chats);
    await new Window(page, app, chats).open("Chat A");
    await wait(2_000);
    const times: number[] = [];
    for (let index = 0; index < 3; index++) {
      await page.goto("about:blank");
      await app.stop();
      await wait(1_500);
      app = await App.start(side, home, {}, app.port);
      const window = new Window(page, app, chats);
      await app.listening();
      times.push((await window.loadAndType("Chat A")) - app.startedAt);
      await window.clearField();
      // The draft is saved a moment after it changed.
      await wait(1_500);
    }
    return { app, window: new Window(page, app, chats), startMs: middle(times) };
  } catch (error) {
    await app.stop();
    throw error;
  }
}

export async function start(run: Run): Promise<Numbers> {
  const context = await Window.context(run.browser);
  try {
    const { app, startMs } = await starts(run, context);
    await app.stop();
    return { "start-to-typing": startMs };
  } finally {
    await context.close();
  }
}

export async function waiting(run: Run): Promise<Numbers> {
  const { browser, size } = run;
  const context = await Window.context(browser);
  const numbers: Numbers = {};
  let app: App | undefined;
  try {
    const started = await starts(run, context);
    app = started.app;
    const { window } = started;
    numbers["start-to-typing"] = started.startMs;
    // Startup work and the first background checks end before anything else is timed.
    await wait(6_000);

    const loads: number[] = [];
    for (let index = 0; index < size.repeats; index++) {
      const session = await context.newCDPSession(window.page);
      await session.send("Network.clearBrowserCache");
      await session.detach();
      await window.page.goto("about:blank");
      const from = wallNow();
      loads.push((await window.loadAndType("Chat A")) - from);
      await window.clearField();
      await wait(1_000);
    }
    numbers["reload-to-typing"] = middle(loads);

    const opens: number[] = [];
    for (let index = 0; index < size.repeats; index++) {
      await window.open("Chat A");
      await wait(1_500);
      opens.push(await window.switchTo("Long", size.longTurns - 1));
      await wait(1_000);
    }
    numbers["open-long"] = middle(opens);

    await window.switchTo("Chat A", PAIR.a - 1);
    await wait(500);
    await window.switchTo("Chat B", PAIR.b - 1);
    const switches: number[] = [];
    for (let index = 0; index < size.repeats * 2; index++) {
      await wait(700);
      switches.push(
        index % 2 === 0
          ? await window.switchTo("Chat A", PAIR.a - 1)
          : await window.switchTo("Chat B", PAIR.b - 1),
      );
    }
    numbers["switch"] = middle(switches);

    for (const [suffix, chat, project] of [
      ["1", "Chat A", "one"],
      ["14", "Many", "many"],
    ] as const) {
      await window.click(chat);
      await wait(1_500);
      // The first message after a start also starts the agent, so it is not a later message.
      await window.turn("bench:edit");
      const sends: number[] = [];
      const ends: number[] = [];
      for (let index = 0; index < size.repeats; index++) {
        await wait(1_500);
        const turn = await window.turn("bench:edit");
        sends.push(turn.sendMs);
        ends.push(turn.doneMs);
      }
      numbers[`send-${suffix}`] = middle(sends);
      numbers[`done-${suffix}`] = middle(ends);
      const fresh: number[] = [];
      for (let index = 0; index < 2; index++) {
        await wait(1_000);
        await window.newChat(project);
        fresh.push((await window.turn("bench:edit")).sendMs);
      }
      numbers[`send-new-${suffix}`] = middle(fresh);
    }

    await window.click("Busy");
    await wait(1_000);
    await window.write("bench:stream 40");
    await window.page.keyboard.press("Enter");
    await wait(1_500);
    await window.switchTo("Long", size.longTurns - 1);
    await wait(2_000);
    await window.write("a");
    const keys: number[] = [];
    for (let index = 0; index < size.keys; index++) {
      await wait(90);
      const length = await window.read<number>("window.__compare.typed().length");
      const drawn = window.until(`() => window.__compare.typed().length > ${length}`);
      await window.page.keyboard.press("abcdefghij"[index % 10]!);
      keys.push((await drawn) - (await window.read<number>("window.__compare.key")));
    }
    numbers["key-to-letter"] = middle(keys);
    return numbers;
  } finally {
    await context.close();
    await app?.stop();
  }
}

const SENTENCE = "bench:edit Read the dates in both formats and add a test for it";

/**
 * The first message after a start of the server, typed or pasted, and words typed and deleted. Each
 * has a start of its own: Codex is one program for all chats and would be warm for a second one.
 */
export async function cold(
  { side, home, saved, browser }: Run,
  agent: "acp" | "codex",
): Promise<Numbers> {
  const chats = restore(saved, home);
  const context = await Window.context(browser);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const log = agent === "codex" ? paths(home).codexLog : paths(home).agentLog;
  const numbers: Numbers = {};
  let app = await App.start(side, home);
  try {
    await app.listening();
    const { page } = await Window.paired(context, app, chats);
    const afterStart = async (chat: string) => {
      await page.goto("about:blank");
      await app.stop();
      await wait(1_500);
      app = await App.start(side, home, {}, app.port);
      await app.listening();
      const window = new Window(page, app, chats);
      await window.open(chat);
      await wait(5_000);
      return window;
    };
    for (const way of ["typed", "pasted"] as const) {
      const used = await afterStart(way === "typed" ? "Chat A" : "Chat B");
      numbers[`cold-${agent}-used-${way}`] = (await used.message(SENTENCE, way, log)).sendMs;
      await wait(2_000);
      const fresh = await afterStart("Busy");
      await fresh.newChat("one");
      await wait(1_000);
      numbers[`cold-${agent}-new-${way}`] = (await fresh.message(SENTENCE, way, log)).sendMs;
      await wait(2_000);
    }
    const window = await afterStart("Busy");
    const from = wallNow();
    await window.write("Read the dates");
    await wait(1_000);
    await window.clearField();
    await wait(2_000);
    numbers[`cold-${agent}-unsent-agents`] = app.agentsBetween(from, wallNow());
    return numbers;
  } finally {
    await context.close();
    await app.stop();
  }
}

/** Processes and processor time of a few later turns, each over a window of the same length. */
async function turns(app: App, window: Window, size: Size, suffix: string, numbers: Numbers) {
  const TURN_WINDOW = 6_000;
  await window.turn("bench:edit");
  await wait(TURN_WINDOW);
  const processes: number[] = [];
  const cpu: number[] = [];
  const trips: number[] = [];
  // While the person waits: from Enter until the agent has the message.
  const startedWaiting: number[] = [];
  const askedWaiting: number[] = [];
  for (let index = 0; index < Math.min(3, size.repeats); index++) {
    const from = wallNow();
    const before = app.cost();
    const { enter, prompt } = await window.turn("bench:edit", 200);
    startedWaiting.push(app.spawnsBetween(enter, prompt).length);
    askedWaiting.push(app.databaseTripsBetween(enter, prompt));
    await wait(Math.max(0, from + TURN_WINDOW - wallNow()));
    cpu.push(app.cost().cpuSeconds - before.cpuSeconds);
    processes.push(app.spawnsBetween(from, wallNow()).length);
    trips.push(app.databaseTripsBetween(from, wallNow()));
  }
  numbers[`processes-turn-${suffix}`] = middle(processes);
  numbers[`cpu-turn-${suffix}`] = middle(cpu);
  numbers[`database-turn-${suffix}`] = middle(trips);
  numbers[`processes-wait-${suffix}`] = middle(startedWaiting);
  numbers[`database-wait-${suffix}`] = middle(askedWaiting);
}

export async function cost(
  { side, home, saved, browser, size }: Run,
  kind: "one" | "many" | "eight",
): Promise<Numbers> {
  const chats = restore(saved, home);
  const context = await Window.context(browser);
  const numbers: Numbers = {};
  const label = kind === "eight" ? "8-chats" : "1-chat";
  const app = await App.start(side, home);
  try {
    await app.listening();
    const window = await Window.paired(context, app, chats);
    await window.open("Chat 1");
    await wait(10_000);
    if (kind !== "many") {
      numbers["memory-start"] = app.cost().memoryMB;
      numbers["window-memory-start"] = await window.heapMB();
    }
    if (kind === "eight") {
      // Chats that have been used: each has a running agent, as after a morning's work.
      for (const name of Object.keys(chats.ids)) {
        await window.click(name);
        await wait(800);
        await window.turn("bench:edit", 100);
      }
      await window.click("Chat 1");
      await wait(1_000);
    }
    await turns(app, window, size, kind === "many" ? "14" : "1", numbers);
    if (kind === "eight") {
      await window.click("Chat 2");
      await wait(1_000);
      await turns(app, window, size, "14", numbers);
    }
    if (kind !== "many") {
      await wait(size.settleSeconds * 1_000);
      const from = wallNow();
      const before = app.cost();
      await wait(size.idleSeconds * 1_000);
      const perMinute = 60_000 / (wallNow() - from);
      const after = app.cost();
      numbers["cpu-idle"] = (after.cpuSeconds - before.cpuSeconds) * perMinute;
      numbers["written-idle"] = (after.writtenKB - before.writtenKB) * perMinute;
      numbers["database-idle"] = app.databaseTripsBetween(from, wallNow()) * perMinute;
      numbers["processes-idle"] = app.spawnsBetween(from, wallNow()).length * perMinute;

      const names = Object.keys(chats.ids);
      const held: number[] = [];
      for (let turn = 0; turn < size.hourTurns; turn++) {
        if (names.length > 1) {
          await window.click(names[turn % names.length]!);
          await wait(300);
        }
        await window.turn("bench:edit", 50);
        held.push(app.cost().memoryMB);
      }
      await wait(10_000);
      numbers["memory-hour"] = app.cost().memoryMB;
      numbers["window-memory-hour"] = await window.heapMB();
      if (held.length > 0) {
        numbers["memory-during"] = middle(held);
        numbers["memory-peak"] = Math.max(...held);
      }
      if (kind === "one" && size.longIdleSeconds > 0) {
        await wait(Math.max(0, size.settleSeconds - 10) * 1_000);
        const idleFrom = wallNow();
        const idleBefore = app.cost();
        await wait(size.longIdleSeconds * 1_000);
        const idleAfter = app.cost();
        numbers["cpu-ten-idle"] = idleAfter.cpuSeconds - idleBefore.cpuSeconds;
        numbers["processes-ten-idle"] = app.spawnsBetween(idleFrom, wallNow()).length;
        numbers["memory-ten-idle"] = idleAfter.memoryMB;
      }
    }
    return Object.fromEntries(
      Object.entries(numbers).map(([name, value]) => [`${name}.${label}`, value]),
    );
  } finally {
    await context.close();
    await app.stop();
  }
}

/** Counts one chat's work and names what is over its limit. */
export async function guard(
  run: Omit<Run, "size" | "home" | "saved">,
  folders: (kind: "one" | "many") => Pick<Run, "home" | "saved">,
) {
  const numbers: Numbers = {};
  for (const kind of ["one", "many"] as const)
    Object.assign(numbers, await cost({ ...run, ...folders(kind), size: GUARD }, kind));
  return Object.entries(LIMITS).map(([id, limit]) => ({
    id,
    limit,
    count: numbers[id]!,
    over: numbers[id]! > limit,
  }));
}

export const spawnLogOf = (home: string) => paths(home).spawnLog;
