import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import { makeSweep } from "./AbandonedBrowserProfiles.ts";

const layer = ProcessRunner.layer.pipe(Layer.provideMerge(NodeServices.layer));

it.effect("deletes only the profile a chat's killed command left behind", () =>
  Effect.gen(function* () {
    const disk = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const temp = yield* disk.makeTempDirectoryScoped({ prefix: "abandoned-profiles-" });
    const proc = path.join(temp, "proc");
    const inProc = (file: string) => (/^\/proc(?=\/|$)/.test(file) ? path.join(temp, file) : file);

    const start = (pid: number, parent: number, command: string, environment = "") =>
      Effect.gen(function* () {
        const folder = path.join(proc, String(pid));
        yield* disk.makeDirectory(folder, { recursive: true });
        yield* disk.writeFileString(path.join(folder, "cmdline"), command);
        yield* disk.writeFileString(path.join(folder, "environ"), environment);
        yield* disk.writeFileString(path.join(folder, "stat"), `${pid} (a b) S ${parent} 1`);
      });
    const kill = (pid: number) => disk.remove(path.join(proc, String(pid)), { recursive: true });
    const chat = "PATH=/bin\0CONCORDIA_THREAD_ID=thread-1\0";
    const profiles = {
      killed: [101, chat],
      scriptStillRuns: [102, chat],
      browserStillRuns: [103, chat],
      ownTerminal: [104, `${chat}TERM_PROGRAM=concordia\0`],
      notFromAChat: [105, "PATH=/bin\0"],
    } as const;
    const nameOf = (pid: number) => `playwright_chromiumdev_profile-abc${pid}`;
    for (const [pid, environment] of Object.values(profiles)) {
      yield* disk.makeDirectory(path.join(temp, nameOf(pid)));
      yield* start(pid + 100, 1, "node script.js");
      yield* start(pid, pid + 100, `chrome\0--user-data-dir=/tmp/${nameOf(pid)}\0`, environment);
      yield* start(pid + 200, pid, `chrome\0--type=gpu\0--user-data-dir=/tmp/${nameOf(pid)}\0`);
    }
    const leftBefore = "playwright_chromiumdev_profile-Before";
    yield* disk.makeDirectory(path.join(temp, leftBefore));

    yield* Effect.gen(function* () {
      const sweep = yield* makeSweep(temp);
      yield* sweep;
      for (const name of ["killed", "ownTerminal", "notFromAChat"] as const) {
        yield* kill(profiles[name][0]);
        yield* kill(profiles[name][0] + 100);
      }
      yield* kill(profiles.scriptStillRuns[0]);
      yield* kill(profiles.browserStillRuns[0] + 100);
      yield* sweep;
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, {
        ...disk,
        readDirectory: (file, options) => disk.readDirectory(inProc(file), options),
        readFileString: (file, encoding) => disk.readFileString(inProc(file), encoding),
      }),
      Effect.provideService(HostProcess.Platform, "linux"),
    );

    const left = (yield* disk.readDirectory(temp)).filter((name) => name !== "proc");
    expect(left.toSorted()).toEqual([...[102, 103, 104, 105].map(nameOf), leftBefore].toSorted());
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
