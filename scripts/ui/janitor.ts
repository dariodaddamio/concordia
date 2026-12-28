#!/usr/bin/env node
// Cleans up after `vp run ui`, also when that is killed and runs no finalizer. It reads the ids of
// the processes to stop from stdin, one per line, until its parent closes the pipe or dies. Then
// it stops them with everything below them and deletes the run's folder.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { Argument, Command } from "effect/cli";

import { descendantsOf } from "../metrics/core/run.ts";
import { run } from "../scenarios/shell.ts";

/** Holds the id of the `vp run ui` that owns a run folder. */
export const OWNER_FILE = "owner";

/** What a kept app leaves beside the folder of runs for the commands that follow. */
export const SESSION_FILE = "session.json";
const decodeSession = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ pid: Schema.Int })),
);

/** Another process can get the id of a killed app, and would then pass for it. */
const forgetSession = Effect.fn("uiJanitor.forgetSession")(
  function* (folder: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const owner = Number(yield* fs.readFileString(path.join(folder, OWNER_FILE)));
    const file = path.resolve(folder, "../..", SESSION_FILE);
    const session = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeSession));
    if (session.pid === owner) yield* fs.remove(file);
  },
  (effect) => Effect.ignore(effect),
);

export const isAlive = (pid: number) =>
  Effect.sync(() => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });

const kill = (pid: number) =>
  Effect.sync(() => {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It ended by itself.
    }
  });

export const stopTree = Effect.fn("uiJanitor.stopTree")(function* (pid: number) {
  if ((yield* HostProcess.Platform) === "win32") {
    yield* run("taskkill", ["/PID", `${pid}`, "/T", "/F"]).pipe(Effect.ignore);
    return;
  }
  const below = yield* descendantsOf(pid).pipe(Effect.orElseSucceed(() => []));
  yield* Effect.forEach([pid, ...below], kill, { discard: true });
});

/** A stopped process can hold its files a moment longer on Windows. */
const removeFolder = (folder: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs
      .remove(folder, { recursive: true, force: true })
      .pipe(Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 25 })),
  );

/** Deletes the folders of runs whose janitor was stopped too, as when a machine loses power. */
export const removeAbandonedRuns = Effect.fn("uiJanitor.removeAbandonedRuns")(function* (
  runs: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const name of yield* fs.readDirectory(runs)) {
    const folder = path.join(runs, name);
    const owner = Number(
      yield* fs.readFileString(path.join(folder, OWNER_FILE)).pipe(Effect.orElseSucceed(() => "")),
    );
    // No owner yet: another run is creating this folder right now.
    if (owner > 0 && !(yield* isAlive(owner))) yield* removeFolder(folder).pipe(Effect.ignore);
  }
});

const command = Command.make("ui-janitor", { folder: Argument.String("folder") }, ({ folder }) =>
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    const pids = yield* stdio.stdin.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.map(Number),
      Stream.filter((pid) => Number.isInteger(pid) && pid > 0),
      Stream.runCollect,
    );
    yield* Effect.forEach(pids, stopTree, { discard: true });
    yield* forgetSession(folder);
    yield* removeFolder(folder);
  }),
);

if (import.meta.main) {
  // Ctrl+C reaches every process of a terminal; this one goes on until its parent is gone.
  process.on("SIGINT", () => {});
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
