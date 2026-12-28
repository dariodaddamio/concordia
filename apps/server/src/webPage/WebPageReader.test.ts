import { NodeHttpServer } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as ServerBrowser from "../preview/ServerBrowser.ts";
import { readablePage } from "./readablePage.ts";
import { parseRobotsTxt } from "./robotsTxt.ts";
import * as WebPageReader from "./WebPageReader.ts";

const ARTICLE = `<title>Tides</title><nav><a href="/home">Home</a></nav>
<main><h1>Tides</h1><p>High water is at <b>six</b>. ${"The harbour is calm. ".repeat(12)}</p>
<ul><li>Cod</li><li>Hake</li></ul><a href="/boats">Boats</a></main><script>1</script>`;

const setup = Effect.fnUntraced(function* () {
  const requests: Array<{ readonly path: string; readonly userAgent: string | undefined }> = [];
  const page = (path: string, response: HttpServerResponse.HttpServerResponse) =>
    HttpRouter.add(
      "GET",
      path as `/${string}`,
      Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
        requests.push({ path: request.url, userAgent: request.headers["user-agent"] });
        return response;
      }),
    );
  yield* HttpRouter.serve(
    Layer.mergeAll(
      page("/robots.txt", HttpServerResponse.text("User-agent: *\nDisallow: /private")),
      page("/article", HttpServerResponse.html(ARTICLE)),
      page("/to-article", HttpServerResponse.redirect("/article")),
      page("/to-private", HttpServerResponse.redirect("/private/page")),
      page("/private/page", HttpServerResponse.html(ARTICLE)),
      page("/to-metadata", HttpServerResponse.redirect("http://169.254.169.254/latest")),
      page("/shell", HttpServerResponse.html("<div id=root></div><script>1</script>")),
      page("/long", HttpServerResponse.text("a".repeat(29_999) + "😀end")),
    ),
    { disableListenLog: true, disableLogger: true },
  ).pipe(Layer.build);
  const port = new URL(HttpServer.formatAddress((yield* HttpServer.HttpServer).address)).port;
  const reader = yield* WebPageReader.make({
    openPage: () => Effect.fail(new ServerBrowser.ServerBrowserLaunchError({ cause: "none here" })),
    allowedHosts: ["127.0.0.1"],
  });
  const read = (path: string, offset?: number) =>
    reader.read({
      url: path.startsWith("/") ? `http://127.0.0.1:${port}${path}` : path,
      offset,
      reader: "thread",
      mayUseBrowser: true,
    });
  return { read, requests };
});

const run = Effect.provide(NodeHttpServer.layerTest);

it.effect("reads a page's main text and links under its own name", () =>
  Effect.gen(function* () {
    const { read, requests } = yield* setup();
    const page = yield* read("/to-article");
    expect(page.title).toBe("Tides");
    expect(page.text).toMatch(/^# Tides\n\nHigh water is at six\..*\n\n- Cod\n- Hake\n\nBoats$/s);
    expect(page.links.map(({ text }) => text)).toEqual(["Boats", "Home"]);
    expect(requests.every(({ userAgent }) => userAgent?.startsWith("Concordia/"))).toBe(true);
    expect((yield* read("/shell")).scriptsNotRun).toBe("browser-failed");

    const first = yield* read("/long");
    expect([first.text.length, first.nextOffset]).toEqual([29_999, 29_999]);
    expect((yield* read("/long", first.nextOffset)).text).toBe("😀end");
  }).pipe(Effect.scoped, run),
);

it.effect("refuses private addresses and robots.txt on every hop", () =>
  Effect.gen(function* () {
    const { read, requests } = yield* setup();
    const refusal = (path: string) =>
      read(path).pipe(
        Effect.flip,
        Effect.map((error) => error._tag),
      );
    for (const url of [
      "http://localhost/",
      "http://10.0.0.1/",
      "http://[::1]/",
      "http://0x0a000001/",
      "http://[::ffff:10.0.0.1]/",
    ]) {
      expect(yield* refusal(url)).toBe("WebPageAddressError");
    }
    expect(yield* refusal("/to-metadata")).toBe("WebPageAddressError");
    expect(yield* refusal("/to-private")).toBe("WebPageRobotsError");
    expect(requests.some(({ path }) => path.startsWith("/private"))).toBe(false);
    expect(yield* refusal("file:///etc/passwd")).toBe("WebPageUrlError");
    expect(yield* refusal("http://user:secret@example.com/")).toBe("WebPageUrlError");
  }).pipe(Effect.scoped, run),
);

it.effect("stops a chat after its hourly number of pages", () =>
  Effect.gen(function* () {
    const { read } = yield* setup();
    yield* Effect.forEach(Array.from({ length: 60 }), () => read("/article"));
    expect((yield* Effect.flip(read("/article")))._tag).toBe("WebPageBudgetError");
  }).pipe(Effect.scoped, run),
);

it("stops at a page built to hold the server up", () => {
  const read = (html: string) => readablePage(html, "https://example.com/");
  expect(read("<div>".repeat(100_000))).toBeUndefined();
  const formatting = Array.from({ length: 400 }, (_, index) => `<b a=${index}>`).join("");
  expect(read(`<p>${formatting}</p>${"<p>x".repeat(50_000)}`)).toBeUndefined();
});

it.each([
  ["User-agent: *\nDisallow: /", "/a", false],
  ["User-agent: other\nDisallow: /", "/a", true],
  ["User-agent: *\nDisallow: /\n\nUser-agent: Concordia/1.0\nAllow: /", "/a", true],
  ["User-agent: a\nUser-agent: concordia\nDisallow: /x\nAllow: /x/y", "/x/y/z", true],
  ["User-agent: *\nDisallow: /*.pdf$", "/a/b.pdf", false],
  ["User-agent: *\nDisallow: /*.pdf$", "/a/b.pdf?x", true],
  ["User-agent: *\nDisallow: /%7ejoe", "/~joe/1", false],
  ["User-agent: *\nDisallow:", "/a", true],
])("reads robots.txt %j for %s as %s", (text, path, allowed) => {
  expect(parseRobotsTxt(text, "concordia")(path)).toBe(allowed);
});
