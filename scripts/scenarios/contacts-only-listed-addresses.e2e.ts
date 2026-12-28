// oxlint-disable effecttsgo/global-timers -- These callbacks run in the browser page.
/// <reference lib="dom" />
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { APP_DIR, CONCORDIA_HOME } from "../e2e.config.ts";
import { runPromise, test, WEB } from "./concordia.ts";
import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { outgoingLog } from "./start-app.ts";

const GUIDE = "docs/user/behind-the-scenes.md";
const ROUTES = "apps/web/src/routes";
const OUTSIDE = /^https?:\/\/(?!(?:127\.0\.0\.1|localhost|\[::1\])[:/])/;

const read = (...file: ReadonlyArray<string>) =>
  runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      return yield* fs.readFileString(path.resolve(...file));
    }),
  );
const hosts = async (home: string) =>
  (await read(outgoingLog(home))).split("\n").filter((host) => host !== "");

/** The addresses in the first column of the tables under "What leaves the computer". */
function listedAddresses(guide: string): ReadonlyArray<RegExp> {
  const section = guide.split("\n## What leaves the computer\n")[1]?.split("\n## ", 1)[0] ?? "";
  return [
    "Connections Concordia makes on its own",
    "Connections after you turn something on",
  ].flatMap((title) => {
    const table = section.split(`\n### ${title}\n`)[1]?.split("\n### ", 1)[0] ?? "";
    const found = table
      .split("\n")
      .filter((line) => line.startsWith("|"))
      .flatMap((row) => [...row.split("|")[1]!.matchAll(/`([^`]+)`/g)])
      .map(([, address]) => {
        // "…" stands for a part of the name that says nothing to a reader.
        const parts = address!.split("…").map((part) => RegExp.escape(part));
        return new RegExp(`^${parts.join("[a-z0-9.-]+")}$`, "i");
      });
    if (found.length === 0) throw new Error(`${GUIDE} has no addresses under "${title}"`);
    return found;
  });
}

/** Every page of the app with an address of its own, so a new one is opened too. */
const pages = runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const files = yield* fs.readDirectory(path.join(APP_DIR, ROUTES));
    return files
      .filter((file) => file.endsWith(".tsx") && !/^__root|\$|^_chat\.tsx$/.test(file))
      .map((file) =>
        file
          .replace(/^_chat\.|\.tsx$/g, "")
          .replace(/^index$/, "")
          .replaceAll(".", "/"),
      )
      .toSorted();
  }),
);

/** Goes to a page without loading the app again, and waits until it stops asking for things. */
const openInApp = (path: string) =>
  new Promise<boolean>((done) => {
    const quiet = () => {
      observer.disconnect();
      done(document.body.innerText.trim() !== "");
    };
    let timer = setTimeout(quiet, 500);
    const observer = new PerformanceObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(quiet, 500);
    });
    observer.observe({ type: "resource" });
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  });

test(
  "The app asks no address that the guide does not list",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    const listed = listedAddresses(await read(APP_DIR, GUIDE));
    // Other scenarios share the app's server. What a server asks when it starts is seen on a new one.
    const earlier = (await hosts(CONCORDIA_HOME)).length;
    const second = startSecondServer(app.baseUrl!, "New", { standInAgents: true });
    await using _second = { [Symbol.asyncDispose]: second.stop };
    await second.ready;

    const asked = new Map<string, string>();
    const askedBy = (who: string, host: string) => {
      if (!listed.some((address) => address.test(host))) asked.set(host, who);
    };
    let page = "of a chat";
    await browser.route(OUTSIDE, async (route) => {
      askedBy(`page ${page}`, new URL(route.request.url).hostname);
      await route.abort();
    });
    // Routes do not see WebSockets, so each one also asks its host in a way they see.
    await browser.addInitScript(() => {
      window.WebSocket = new Proxy(window.WebSocket, {
        construct(Socket, args: ConstructorParameters<typeof WebSocket>) {
          const url = new URL(args[0], location.href);
          // The app's own address holds a ticket that works once.
          if (url.host !== location.host) new Image().src = url.href.replace(/^ws/, "http");
          return new Socket(...args);
        },
      });
    });

    const project = await concordia.project("Shop");
    const thread = await concordia.thread({
      project,
      title: "Compare two pages",
      messages: ["Compare https://example.com/prices with https://example.org/prices"],
      model: "showcase",
    });
    await concordia.open(thread);
    await expect(screen.getByRole("textbox")).toBeVisible({ timeout: 60_000 });
    for (const path of await pages) {
      page = `/${path}`;
      // A page that never appears asks nothing, and would pass without having been looked at.
      if (!(await browser.evaluate(openInApp, page))) throw new Error(`${page} stayed empty`);
    }

    const atStart = await hosts(SECOND_HOME);
    // Its agents ask for their newest version, so a list without it means that nobody watched.
    expect(atStart).toContain("registry.npmjs.org");
    for (const host of atStart) askedBy("server at its start", host);
    for (const host of (await hosts(CONCORDIA_HOME)).slice(earlier)) askedBy("server", host);
    expect([...asked].map(([host, who]) => `${host} (${who})`)).toEqual([]);
  },
);
