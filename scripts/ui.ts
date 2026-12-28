#!/usr/bin/env node
// `vp run ui`: lets an agent see and use this checkout's interface without a window.
// See docs/operations/03_headless-interface.md.
// oxlint-disable effecttsgo/node-builtin-import -- NodeHttpServer takes a node:http server.
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NetService from "@concordia/shared/Net";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Argument, Command, Flag } from "effect/cli";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { startApp, uiFolder, UiError } from "./ui/app.ts";
import { isAlive, SESSION_FILE } from "./ui/janitor.ts";
import { STATE_NAMES, STATES } from "./ui/states.ts";
import {
  parseSize,
  STEP_HELP,
  StepsResult,
  takeSteps,
  unknownStep,
  waitForApp,
  watchErrors,
} from "./ui/steps.ts";

/** What a kept app leaves in the checkout for the commands that follow. */
const KeptSession = Schema.Struct({
  pid: Schema.Int,
  port: Schema.Int,
  token: Schema.String,
  state: Schema.String,
});
/** The shell or `vp` that runs this. Killing it does not reach this process by itself. */
const parent = process.ppid;
const parentIsThere = Effect.flatMap(isAlive(parent), (alive) =>
  Effect.sync(() => alive && process.ppid === parent),
);
const KeptSessionJson = Schema.fromJsonString(KeptSession);
const decodeKeptSession = Schema.decodeEffect(KeptSessionJson);
const encodeKeptSession = Schema.encodeEffect(KeptSessionJson);
const Request = Schema.Struct({
  steps: Schema.Array(Schema.String),
  stop: Schema.Boolean,
});

const sessionFile = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join(yield* uiFolder, SESSION_FILE);
});

/** The app this checkout keeps open, if its process is still there. */
const keptSession = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const kept = yield* fs
    .readFileString(yield* sessionFile)
    .pipe(Effect.flatMap(decodeKeptSession), Effect.option);
  return Option.isSome(kept) && (yield* isAlive(kept.value.pid)) ? kept : Option.none();
});

const ask = (kept: typeof KeptSession.Type, request: typeof Request.Type) =>
  HttpClientRequest.post(`http://127.0.0.1:${kept.port}/`).pipe(
    HttpClientRequest.bearerToken(kept.token),
    HttpClientRequest.bodyJson(request),
    Effect.flatMap(HttpClient.execute),
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(StepsResult)),
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(
      (cause) => new UiError({ message: `The app kept open does not answer: ${cause.message}` }),
    ),
  );

const report = Effect.fn("ui.report")(function* (result: StepsResult) {
  if (result.output !== "") yield* Console.log(result.output);
  if (!result.ok) process.exitCode = 1;
});

/** Answers the commands that follow until one says stop, or none came for `idleMinutes`. */
const keepOpen = Effect.fn("ui.keepOpen")(function* (input: {
  readonly state: string;
  readonly idleMinutes: number;
  readonly take: (steps: ReadonlyArray<string>) => Effect.Effect<StepsResult>;
  readonly died: Effect.Effect<never, UiError>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* sessionFile;
  const random = yield* SecureRandom.SecureRandom;
  const token = `${yield* random.uuidV4()}${yield* random.uuidV4()}`;
  const stopped = yield* Deferred.make<void>();
  const oneAtATime = yield* Semaphore.make(1);
  let lastUse = yield* Clock.currentTimeMillis;
  const app = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (request.headers.authorization !== `Bearer ${token}`) {
      return HttpServerResponse.empty({ status: 401 });
    }
    const { steps, stop } = yield* HttpServerRequest.schemaBodyJson(Request);
    lastUse = yield* Clock.currentTimeMillis;
    const result = yield* oneAtATime.withPermit(input.take(steps));
    lastUse = yield* Clock.currentTimeMillis;
    if (stop)
      yield* Deferred.succeed(stopped, undefined).pipe(Effect.delay(100), Effect.forkDetach);
    return yield* HttpServerResponse.json(result);
  });
  const context = yield* Layer.build(
    NodeHttpServer.layer(() => NodeHttp.createServer(), { port: 0, host: "127.0.0.1" }),
  );
  yield* Effect.gen(function* () {
    yield* HttpServer.serveEffect(app);
    const { address } = yield* HttpServer.HttpServer;
    const kept = yield* encodeKeptSession({
      pid: process.pid,
      port: address._tag === "UnixPathAddress" ? 0 : address.port,
      token,
      state: input.state,
    });
    yield* Effect.acquireRelease(fs.writeFileString(file, kept, { mode: 0o600 }), () =>
      fs.remove(file, { force: true }).pipe(Effect.ignore),
    );
    yield* Console.log(
      `Ready. Send steps with: vp run ui "<step>" ... Stop with: vp run ui --stop (or by itself after ${input.idleMinutes} idle minutes).`,
    );
    const idle = Effect.gen(function* () {
      const limit = input.idleMinutes * 60_000;
      while ((yield* parentIsThere) && (yield* Clock.currentTimeMillis) - lastUse < limit) {
        yield* Effect.sleep("1 second");
      }
    });
    yield* Effect.raceAllFirst([Deferred.await(stopped), idle, input.died]);
  }).pipe(Effect.provide(context));
}, Effect.scoped);

const command = Command.make(
  "ui",
  {
    steps: Argument.String("step").pipe(
      Argument.withDescription("What to do on the page. Default: shot and tree."),
      Argument.variadic(),
    ),
    state: Flag.Literals("state", STATE_NAMES).pipe(
      Flag.withDescription(
        STATE_NAMES.map((name) => `${name}: ${STATES[name].description}`).join("; "),
      ),
      Flag.optional,
    ),
    size: Flag.String("size").pipe(
      Flag.withDescription("Page size, such as 390x844. Default: 1280x800."),
      Flag.optional,
    ),
    theme: Flag.Literals("theme", ["light", "dark"]).pipe(
      Flag.withDescription("Default: light."),
      Flag.optional,
    ),
    language: Flag.String("language").pipe(
      Flag.withDescription("Language code, such as de. Default: en."),
      Flag.optional,
    ),
    scale: Flag.Int("scale").pipe(
      Flag.withDescription("Pixels of a picture for each pixel of the page. Default: 1."),
      Flag.withDefault(1),
    ),
    keep: Flag.Boolean("keep").pipe(
      Flag.withDescription(
        "Stay open after the steps, for the commands that follow. Run it as a background task: it stops with its shell.",
      ),
      Flag.withDefault(false),
    ),
    stop: Flag.Boolean("stop").pipe(
      Flag.withDescription("Stop the app --keep left open in this checkout."),
      Flag.withDefault(false),
    ),
    built: Flag.Boolean("built").pipe(
      Flag.withDescription(
        "Build the web client first and use that, as users get it. Slow after every change.",
      ),
      Flag.withDefault(false),
    ),
    idleMinutes: Flag.Int("idle-minutes").pipe(
      Flag.withDescription("When --keep stops by itself without a command. Default: 10."),
      Flag.withDefault(10),
    ),
  },
  Effect.fn("ui")(function* (input) {
    const unknown = unknownStep(input.steps);
    if (unknown !== undefined) {
      return yield* new UiError({ message: `"${unknown}" is not a step.\n\n${STEP_HELP}` });
    }
    const size = parseSize(Option.getOrElse(input.size, () => "1280x800"));
    if (size === undefined) {
      return yield* new UiError({ message: "--size needs <width>x<height>, such as 390x844." });
    }
    const kept = yield* keptSession;
    if (input.stop) {
      if (Option.isNone(kept)) return yield* Console.log("No app is open in this checkout.");
      yield* ask(kept.value, { steps: [], stop: true });
      while (yield* isAlive(kept.value.pid)) yield* Effect.sleep(100);
      return yield* Console.log("Stopped.");
    }
    const steps = input.steps.length > 0 || input.keep ? input.steps : ["shot", "tree"];
    if (Option.isSome(kept)) {
      if (input.keep || input.built || Option.isSome(input.state)) {
        return yield* new UiError({
          message: `This checkout already keeps an app open, with the state ${kept.value.state}. Leave out --state, --built and --keep to use it, or stop it with --stop.`,
        });
      }
      const looks = (["size", "theme", "language"] as const).flatMap((name) =>
        Option.match(input[name], { onNone: () => [], onSome: (value) => [`${name} ${value}`] }),
      );
      return yield* report(yield* ask(kept.value, { steps: [...looks, ...steps], stop: false }));
    }

    const state = Option.getOrElse(input.state, () => "empty" as const);
    const app = yield* startApp({
      built: input.built,
      state,
      look: {
        size,
        theme: Option.getOrElse(input.theme, () => "light" as const),
        language: Option.getOrElse(input.language, () => "en"),
        scale: input.scale,
      },
    });
    const session = watchErrors(app);
    yield* waitForApp(session);
    const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    const take = (next: ReadonlyArray<string>) =>
      takeSteps(session, next).pipe(Effect.provideContext(services));
    const first = app.firstPath === "/" ? [] : [`go ${app.firstPath}`];
    yield* report(yield* take([...first, ...steps]));
    if (input.keep)
      yield* keepOpen({ state, idleMinutes: input.idleMinutes, take, died: app.died });
  }),
).pipe(
  Command.withDescription(
    `See and use this checkout's interface without a window, on made-up data.\n\n${STEP_HELP}`,
  ),
);

if (import.meta.main) {
  // A closed terminal or a dropped SSH session sends SIGHUP; runMain cleans up on SIGTERM.
  process.on("SIGHUP", () => process.kill(process.pid, "SIGTERM"));
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.catchTags({
      UiError: (error) => report({ ok: false, output: error.message }),
    }),
    Effect.provide([NodeServices.layer, NodeCrypto.layer, NetService.layer]),
    NodeRuntime.runMain,
  );
}
