import * as HostProcess from "@concordia/shared/HostProcess";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { Page } from "playwright-core";

import packageJson from "../../package.json" with { type: "json" };
import { ownAddresses, publicProxy } from "../htmlRender/publicProxy.ts";
import * as McpWebhookTransport from "../mcp/McpWebhookTransport.ts";
import * as ServerBrowser from "../preview/ServerBrowser.ts";
import { type ReadablePage, readablePage } from "./readablePage.ts";
import { ALLOW_ALL, parseRobotsTxt, REFUSE_ALL } from "./robotsTxt.ts";

/** The name sites see and can address in robots.txt. It never claims to be a person's browser. */
const ROBOTS_NAME = "concordia";
const USER_AGENT = `Concordia/${packageJson.version} (automated page reader for a coding agent)`;

const MAX_REDIRECTS = 5;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_ROBOTS_BYTES = 512 * 1024;
const MAX_TEXT_CHARS = 30_000;
const MAX_LINKS = 100;
const MAX_CONCURRENT_READS = 4;
const MAX_PAGES_PER_HOUR = 60;
const HOUR_MS = 60 * 60_000;
const FETCH_TIMEOUT = "15 seconds";
// With the fetch before it, this stays under the 60 seconds after which providers drop a tool call.
const BROWSER_TIMEOUT = "25 seconds";
const BROWSER_TEXT_TIMEOUT_MS = 8_000;
const BROWSER_SETTLE_TIMEOUT_MS = 3_000;
const MAX_BROWSER_REQUESTS = 200;
/** Less text than this from a page with scripts means the scripts write the page. */
const MIN_TEXT_CHARS = 200;

const HostField = { host: Schema.String };

class WebPageUrlError extends Schema.TaggedError<WebPageUrlError>()("WebPageUrlError", {}) {
  override get message(): string {
    return "Pass a full http or https address without a user name or password.";
  }
}

class WebPageAddressError extends Schema.TaggedError<WebPageAddressError>()("WebPageAddressError", {
  ...HostField,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `${this.host} is not a public address, or its name does not resolve. Only public web pages can be read; open a local one in the browser instead.`;
  }
}

class WebPageRobotsError extends Schema.TaggedError<WebPageRobotsError>()(
  "WebPageRobotsError",
  HostField,
) {
  override get message(): string {
    return `The robots.txt of ${this.host} asks programs not to read this page, or could not be read. Do not get the page another way; ask the user for its text if you need it.`;
  }
}

class WebPageBudgetError extends Schema.TaggedError<WebPageBudgetError>()(
  "WebPageBudgetError",
  {},
) {
  override get message(): string {
    return `This chat has read ${MAX_PAGES_PER_HOUR} pages in the last hour, which is the limit.`;
  }
}

class WebPageRequestError extends Schema.TaggedError<WebPageRequestError>()("WebPageRequestError", {
  ...HostField,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `${this.host} could not be reached, or did not answer in time.`;
  }
}

class WebPageRedirectError extends Schema.TaggedError<WebPageRedirectError>()(
  "WebPageRedirectError",
  HostField,
) {
  override get message(): string {
    return `${this.host} redirected more than ${MAX_REDIRECTS} times, or to something that is not a web page.`;
  }
}

class WebPageStatusError extends Schema.TaggedError<WebPageStatusError>()("WebPageStatusError", {
  ...HostField,
  status: Schema.Number,
}) {
  override get message(): string {
    return `${this.host} answered with status ${this.status} instead of the page.`;
  }
}

class WebPageContentError extends Schema.TaggedError<WebPageContentError>()("WebPageContentError", {
  ...HostField,
  contentType: Schema.String,
}) {
  override get message(): string {
    return `${this.host} sent ${this.contentType || "a file without a type"}, not a page with text.`;
  }
}

class WebPageTooComplexError extends Schema.TaggedError<WebPageTooComplexError>()(
  "WebPageTooComplexError",
  HostField,
) {
  override get message(): string {
    return `The page from ${this.host} has too many or too deeply nested elements to read.`;
  }
}

export type WebPageError =
  | WebPageUrlError
  | WebPageAddressError
  | WebPageRobotsError
  | WebPageBudgetError
  | WebPageRequestError
  | WebPageRedirectError
  | WebPageStatusError
  | WebPageContentError
  | WebPageTooComplexError;

export interface WebPage {
  /** After redirects. */
  readonly url: string;
  readonly title: string;
  readonly text: string;
  readonly links: ReadablePage["links"];
  readonly linksOmitted: number;
  /** Where the next part starts. Unset when the text ends here. */
  readonly nextOffset?: number;
  /** The page was larger than what is read of it, so its end is missing for good. */
  readonly pageCut: boolean;
  readonly usedBrowser: boolean;
  /** Why the text of a page that needs JavaScript is missing. */
  readonly scriptsNotRun?: "browser-not-allowed" | "browser-failed";
}

export class WebPageReader extends Context.Service<
  WebPageReader,
  {
    /** Reads a public page. `reader` is whose hourly allowance it counts against. */
    readonly read: (input: {
      readonly url: string;
      readonly offset?: number | undefined;
      readonly reader: string;
      readonly mayUseBrowser: boolean;
    }) => Effect.Effect<WebPage, WebPageError>;
  }
>()("concordia/webPage/WebPageReader") {}

const parseWebUrl = (text: string, base?: string) => {
  if (!URL.canParse(text, base)) return undefined;
  const url = new URL(text, base);
  const isWeb = url.protocol === "http:" || url.protocol === "https:";
  if (!isWeb || url.username !== "" || url.password !== "") return undefined;
  url.hash = "";
  return url;
};

const readUpTo = <E>(body: Stream.Stream<Uint8Array, E>, limit: number) =>
  Effect.suspend(() => {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    return body.pipe(
      Stream.takeUntil((chunk) => {
        chunks.push(chunk);
        size += chunk.byteLength;
        return size > limit;
      }),
      Stream.runDrain,
      Effect.map(() => ({
        bytes: Buffer.concat(chunks).subarray(0, limit),
        isCut: size > limit,
      })),
    );
  });

const decodeText = (bytes: Uint8Array, contentType: string) => {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  const label =
    /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
};

const isHtml = (type: string) => type === "text/html" || type === "application/xhtml+xml";
const isPlainText = (type: string) =>
  type.startsWith("text/") || /^application\/(?:json|xml|[\w.-]+\+(?:json|xml))$/.test(type);

const sliceText = (text: string, offset: number) => {
  const end = offset + MAX_TEXT_CHARS;
  if (text.length <= end) return { text: text.slice(offset).toWellFormed() };
  // Half an emoji serializes to a lone surrogate escape, which provider JSON parsers reject.
  const last = text.charCodeAt(end - 1);
  const nextOffset = last >= 0xd800 && last <= 0xdbff ? end - 1 : end;
  return { text: text.slice(offset, nextOffset).toWellFormed(), nextOffset };
};

// The shared browser hides automation from the sites a person signs in to; this page must not.
// WebRTC would send UDP, which no proxy carries.
const HONEST_PAGE = `Object.defineProperty(Navigator.prototype, "webdriver", { get: () => true });
delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection;`;
const UNREAD_RESOURCES = new Set(["image", "media", "font", "texttrack", "manifest"]);

/** Runs the scripts of a page already fetched, and returns the HTML they leave behind. */
const renderHtml = async (
  page: Page,
  input: {
    readonly url: URL;
    readonly html: string;
    readonly allows: (url: URL) => Promise<boolean>;
  },
) => {
  const context = page.context();
  let requests = 0;
  let isServed = false;
  await context.addInitScript(HONEST_PAGE);
  await context.routeWebSocket(/.*/, (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    const type = request.resourceType();
    if (type === "document") {
      if (isServed || request.url() !== input.url.href) return route.abort("aborted");
      isServed = true;
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: input.html });
    }
    requests += 1;
    const url = parseWebUrl(request.url());
    if (requests > MAX_BROWSER_REQUESTS || UNREAD_RESOURCES.has(type) || url === undefined) {
      return route.abort();
    }
    return (await input.allows(url)) ? route.continue() : route.abort();
  });
  await page.goto(input.url.href, { waitUntil: "domcontentloaded" });
  // Neither wait has to succeed: a page that stays short or busy is read as it is.
  await page
    .waitForFunction(
      `(document.body?.innerText.trim().length ?? 0) >= ${MIN_TEXT_CHARS}`,
      undefined,
      { timeout: BROWSER_TEXT_TIMEOUT_MS },
    )
    .catch(() => undefined);
  await page
    .waitForLoadState("networkidle", { timeout: BROWSER_SETTLE_TIMEOUT_MS })
    .catch(() => undefined);
  return (await page.content()).slice(0, MAX_PAGE_BYTES);
};

export const make = Effect.fn("WebPageReader.make")(function* (options: {
  readonly openPage: ServerBrowser.ServerBrowser["Service"]["scratchPage"];
  /** Hosts that may be private. Only tests name any. */
  readonly allowedHosts: ReadonlyArray<string>;
}) {
  const networkInterfaces = yield* HostProcess.NetworkInterfaces;
  const isPublic = (address: string) =>
    McpWebhookTransport.isGloballyRoutable(address) &&
    !ownAddresses(networkInterfaces).check(address, address.includes(":") ? "ipv6" : "ipv4");
  const guard = McpWebhookTransport.make(options.allowedHosts, isPublic);
  const http = Context.get(yield* Layer.build(guard.layerClient), HttpClient.HttpClient);
  const reads = yield* Semaphore.make(MAX_CONCURRENT_READS);
  const tabs = yield* Semaphore.make(1);
  const readAt = new Map<string, ReadonlyArray<number>>();

  const checkAddress = (url: URL) =>
    guard
      .check(url)
      .pipe(Effect.mapError((cause) => new WebPageAddressError({ host: url.host, cause })));

  const get = Effect.fn("WebPageReader.get")(
    function* (url: URL) {
      yield* checkAddress(url);
      return yield* http
        .execute(
          HttpClientRequest.get(url.href, {
            headers: {
              "user-agent": USER_AGENT,
              accept: "text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.5",
              // Node's client does not unpack, so a small answer cannot grow in memory either.
              "accept-encoding": "identity",
            },
          }),
        )
        .pipe(Effect.mapError((cause) => new WebPageRequestError({ host: url.host, cause })));
    },
    // The address is what an agent looks up for its user; it goes into no trace.
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  );

  /** Follows redirects itself: `get` checks the address of every hop, `mayRead` its robots.txt. */
  const follow = Effect.fn("WebPageReader.follow")(function* <E>(
    start: URL,
    mayRead: (url: URL) => Effect.Effect<unknown, E>,
  ) {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      yield* mayRead(url);
      const response = yield* get(url);
      const location = response.headers.location;
      if (response.status < 300 || response.status >= 400 || location === undefined) {
        return { url, response };
      }
      yield* readUpTo(response.stream, 0).pipe(Effect.ignore);
      const next = parseWebUrl(location, url.href);
      if (next === undefined) break;
      url = next;
    }
    return yield* new WebPageRedirectError({ host: url.host });
  });

  const robots = yield* Cache.make({
    capacity: 500,
    timeToLive: "10 minutes",
    lookup: Effect.fnUntraced(
      function* (origin: string) {
        const { response } = yield* follow(new URL("/robots.txt", origin), () => Effect.void);
        const { bytes } = yield* readUpTo(response.stream, MAX_ROBOTS_BYTES);
        if (response.status === 200) return parseRobotsTxt(decodeText(bytes, ""), ROBOTS_NAME);
        // RFC 9309: no such file allows everything, and a server in trouble nothing.
        return response.status >= 400 && response.status < 500 && response.status !== 429
          ? ALLOW_ALL
          : REFUSE_ALL;
      },
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed(() => REFUSE_ALL),
    ),
  });
  const isAllowed = (url: URL) =>
    Cache.get(robots, url.origin).pipe(
      Effect.map((allows) => allows(`${url.pathname}${url.search}`)),
    );

  const spend = Effect.fnUntraced(function* (reader: string) {
    const now = yield* Clock.currentTimeMillis;
    for (const [other, times] of readAt) {
      if (times.every((time) => now - time >= HOUR_MS)) readAt.delete(other);
    }
    const recent = (readAt.get(reader) ?? []).filter((time) => now - time < HOUR_MS);
    if (recent.length >= MAX_PAGES_PER_HOUR) return yield* new WebPageBudgetError();
    readAt.set(reader, [...recent, now]);
  });

  const toReadable = (html: string, url: URL) =>
    Effect.suspend(() => {
      const page = readablePage(html, url.href);
      return page === undefined
        ? Effect.fail(new WebPageTooComplexError({ host: url.host }))
        : Effect.succeed(page);
    });

  const fetchPage = Effect.fn("WebPageReader.fetchPage")(function* (start: URL) {
    // The address first: a private one is refused as such, not for a robots.txt nobody may ask for.
    const { url, response } = yield* follow(start, (hop) =>
      checkAddress(hop).pipe(
        Effect.andThen(isAllowed(hop)),
        Effect.filterOrFail(
          (allowed) => allowed,
          () => new WebPageRobotsError({ host: hop.host }),
        ),
      ),
    );
    const contentType = response.headers["content-type"] ?? "";
    const type = contentType.split(";")[0]!.trim().toLowerCase();
    const encoding = response.headers["content-encoding"]?.trim().toLowerCase() ?? "identity";
    const refusal =
      response.status !== 200
        ? new WebPageStatusError({ host: url.host, status: response.status })
        : encoding !== "identity"
          ? new WebPageContentError({ host: url.host, contentType: `${encoding} data` })
          : isHtml(type) || isPlainText(type)
            ? undefined
            : new WebPageContentError({ host: url.host, contentType: type.slice(0, 100) });
    if (refusal !== undefined) {
      yield* readUpTo(response.stream, 0).pipe(Effect.ignore);
      return yield* refusal;
    }
    const { bytes, isCut } = yield* readUpTo(response.stream, MAX_PAGE_BYTES).pipe(
      Effect.mapError((cause) => new WebPageRequestError({ host: url.host, cause })),
    );
    return { url, isCut, isHtml: isHtml(type), body: decodeText(bytes, contentType) };
  });

  const renderPage = Effect.fn("WebPageReader.renderPage")(
    function* (url: URL, html: string) {
      const services = yield* Effect.context<never>();
      const proxy = yield* publicProxy;
      const page = yield* options.openPage({
        userAgent: USER_AGENT,
        serviceWorkers: "block",
        acceptDownloads: false,
        // Chromium would otherwise reach this machine around the proxy.
        proxy: { server: `socks5://127.0.0.1:${proxy.port}`, bypass: "<-loopback>" },
      });
      return yield* Effect.tryPromise({
        try: () =>
          renderHtml(page, {
            url,
            html,
            allows: (resource) => Effect.runPromiseWith(services)(isAllowed(resource)),
          }),
        catch: (cause) => new WebPageRequestError({ host: url.host, cause }),
      });
    },
    Effect.provideService(HostProcess.NetworkInterfaces, networkInterfaces),
    Effect.scoped,
    tabs.withPermits(1),
    Effect.timeout(BROWSER_TIMEOUT),
  );

  const read: WebPageReader["Service"]["read"] = Effect.fn("WebPageReader.read")(function* (input) {
    const start = parseWebUrl(input.url);
    if (start === undefined) return yield* new WebPageUrlError();
    yield* spend(input.reader);
    const fetched = yield* fetchPage(start).pipe(
      Effect.timeoutOrElse({
        duration: FETCH_TIMEOUT,
        orElse: () =>
          Effect.fail(new WebPageRequestError({ host: start.host, cause: "timed out" })),
      }),
    );
    const { url } = fetched;
    const offset = input.offset ?? 0;
    if (!fetched.isHtml) {
      const part = sliceText(fetched.body, offset);
      return {
        ...part,
        url: url.href,
        title: "",
        links: [],
        linksOmitted: 0,
        pageCut: fetched.isCut,
        usedBrowser: false,
      };
    }
    const plain = yield* toReadable(fetched.body, url);
    const needsScripts = plain.hasScripts && plain.markdown.length < MIN_TEXT_CHARS;
    const rendered =
      needsScripts && input.mayUseBrowser
        ? yield* renderPage(url, fetched.body).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("A page could not be read in the shared browser.", { cause }),
            ),
            Effect.option,
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.succeedNone,
                onSome: (html) => Effect.asSome(toReadable(html, url)),
              }),
            ),
          )
        : Option.none<ReadablePage>();
    const page = Option.getOrElse(rendered, () => plain);
    // The links come with the first part only.
    const links = offset === 0 ? page.links : [];
    return {
      ...sliceText(page.markdown, offset),
      url: url.href,
      title: page.title.slice(0, 300).toWellFormed(),
      links: links.slice(0, MAX_LINKS),
      linksOmitted: Math.max(0, links.length - MAX_LINKS),
      pageCut: fetched.isCut,
      usedBrowser: Option.isSome(rendered),
      ...(needsScripts && Option.isNone(rendered)
        ? {
            scriptsNotRun: input.mayUseBrowser
              ? ("browser-failed" as const)
              : ("browser-not-allowed" as const),
          }
        : {}),
    };
  }, reads.withPermits(1));

  return WebPageReader.of({ read });
});

export const layer = Layer.effect(
  WebPageReader,
  Effect.flatMap(ServerBrowser.ServerBrowser, ({ scratchPage }) =>
    make({ openPage: scratchPage, allowedHosts: [] }),
  ),
);
