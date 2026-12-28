// oxlint-disable effecttsgo/node-builtin-import -- junctions and long path names need Node's own calls
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { type OrchestrationProjectShell, ProjectId } from "@concordia/contracts";
import * as HostProcess from "@concordia/shared/HostProcess";
import { windowsPowerShellPath } from "@concordia/shared/windowsSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WindowsDefender from "./WindowsDefender.ts";
import * as Folders from "./windowsDefenderFolders.ts";

const shop = String.raw`D:\work\shop`;
const blog = String.raw`D:\work\blog`;
const system = String.raw`C:\Windows\System32`;

const readArguments = (text: string) => ({
  mode: /\$mode = '(\w+)'/.exec(text)?.[1],
  paths: Buffer.from(/\$data = '([^']*)'/.exec(text)?.[1] ?? "", "base64")
    .toString("utf8")
    .split("\n"),
});

/** Stands in for Windows: its status, Defender's exclusions, and the record behind the prompt. */
const setup = Effect.gen(function* () {
  const state = {
    status: ["Normal", "True", "True", "False"],
    projects: new Map([
      ["shop", shop],
      ["blog", blog],
      ["system", system],
    ]),
    links: new Map<string, string>(),
    excluded: new Set<string>(),
    record: new Set<string>(),
    answer: "yes" as "yes" | "no",
    prompts: [] as Array<ReturnType<typeof readArguments>>,
  };
  const run = (script: string, environment: Readonly<Record<string, unknown>>) => {
    if (script === Folders.RECORD_SCRIPT) {
      const lines = [...state.record].map((path) => `1 ${Buffer.from(path).toString("base64")}`);
      return { output: [...lines, "end"].join("\r\n"), code: 0 };
    }
    if (script !== Folders.ELEVATE_SCRIPT) return { output: state.status.join("\r\n"), code: 0 };
    const request = readArguments(String(environment[Folders.ARGUMENTS_VARIABLE]));
    state.prompts.push(request);
    if (state.answer === "no") return { output: "", code: Folders.CHANGE_EXIT.declined };
    for (const path of request.paths) {
      if (request.mode === "add" && !state.excluded.has(path)) {
        state.excluded.add(path);
        state.record.add(path);
      }
      if (request.mode === "remove" && state.record.delete(path)) state.excluded.delete(path);
    }
    return { output: "", code: Folders.CHANGE_EXIT.done };
  };
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      if (command._tag !== "StandardCommand") throw new Error("Expected one program.");
      const script = Buffer.from(String(command.args.at(-1)), "base64").toString("utf16le");
      const { output, code } = run(script, command.options.env ?? {});
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
        exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.make(Buffer.from(output)),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  const service = yield* WindowsDefender.WindowsDefender.pipe(
    Effect.provide(
      WindowsDefender.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Layer.succeed(HostProcess.Platform, "win32"),
            Layer.succeed(HostProcess.HomeDirectory, String.raw`C:\Users\user`),
            Layer.succeed(HostProcess.Environment, { SystemRoot: String.raw`C:\Windows` }),
            FileSystem.layerNoop({
              realPath: (path) => Effect.succeed(state.links.get(path) ?? path),
              stat: () => Effect.succeed({ type: "Directory" } as FileSystem.File.Info),
            }),
            Layer.succeed(ProjectStore.ProjectStoreV2, {
              listShells: () =>
                Effect.sync(() =>
                  [...state.projects].map(
                    ([title, workspaceRoot]) =>
                      ({
                        id: ProjectId.make(title),
                        title,
                        workspaceRoot,
                      }) as OrchestrationProjectShell,
                  ),
                ),
            } as unknown as ProjectStore.ProjectStoreV2["Service"]),
          ),
        ),
      ),
    ),
  );
  return { state, service };
});

const layerTest = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "concordia-defender-" }),
  ServerSettings.layerTest(),
).pipe(Layer.provideMerge(NodeServices.layer));

describe("WindowsDefender folders", () => {
  it.effect("takes back exactly what it added, also after the project is gone", () =>
    Effect.gen(function* () {
      const { state, service } = yield* setup;
      state.excluded.add(blog);
      const added = yield* service.changeFolders({ change: "leaveOut", paths: [shop, blog] });
      expect(added).toMatchObject({
        outcome: "done",
        alreadyLeftOut: [blog],
        folders: { leftOut: [{ path: shop, confirmed: true }] },
      });

      state.projects.delete("shop");
      expect((yield* service.folders)?.leftOut).toEqual([{ path: shop, confirmed: true }]);
      expect(yield* service.changeFolders({ change: "scanAgain", paths: [blog] })).toMatchObject({
        outcome: "refused",
      });
      expect(yield* service.changeFolders({ change: "scanAgain", paths: [shop] })).toMatchObject({
        outcome: "done",
        folders: { leftOut: [] },
      });
      expect(state.excluded).toEqual(new Set([blog]));
      expect(state.prompts).toEqual([
        { mode: "add", paths: [shop, blog] },
        { mode: "remove", paths: [shop] },
      ]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("changes nothing when the person says no", () =>
    Effect.gen(function* () {
      const { state, service } = yield* setup;
      state.answer = "no";
      expect(yield* service.changeFolders({ change: "leaveOut", paths: [shop] })).toMatchObject({
        outcome: "declined",
        folders: { leftOut: [] },
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("never asks Windows for a folder it did not offer", () =>
    Effect.gen(function* () {
      const { state, service } = yield* setup;
      state.links.set(blog, String.raw`C:\Windows\Temp`);
      for (const path of [String.raw`D:\elsewhere`, system, blog, String.raw`C:\Windows\Temp`]) {
        expect(
          yield* service.changeFolders({ change: "leaveOut", paths: [shop, path] }),
          path,
        ).toMatchObject({ outcome: "refused" });
      }
      expect(state.prompts).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect.each([
    ["is off", ["Normal", "True", "False", "False"]],
    ["gave way to another antivirus", ["Passive", "True", "False", "False"]],
    ["is managed by an organization", ["Normal", "True", "True", "True"]],
  ] as const)("leaves nothing out when Defender %s", ([, status]) =>
    Effect.gen(function* () {
      const { state, service } = yield* setup;
      state.status = [...status];
      expect(yield* service.changeFolders({ change: "leaveOut", paths: [shop] })).toMatchObject({
        outcome: "refused",
      });
      expect(state.prompts).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );
});

const home = String.raw`C:\Users\user`;
const REFUSED_PATHS = [
  "shop",
  String.raw`.\shop`,
  String.raw`D:\it's`,
  String.raw`D:\a"b`,
  "D:\\a\u0007b",
  "D:\\a\u202eb",
  String.raw`D:\work\*`,
  String.raw`D:\wor?`,
  String.raw`D:\%NAME%`,
  String.raw`\\server\share`,
  String.raw`\\?\D:\work`,
  String.raw`\\.\D:`,
  "D:\\",
  String.raw`C:\Users`,
  String.raw`C:\Windows`,
  String.raw`c:\windows\Temp`,
  String.raw`C:\Program Files\tool`,
  String.raw`C:\PROGRA~1\tool`,
  String.raw`C:\ProgramData\tool`,
  String.raw`C:\Windows.`,
  String.raw`C:\work\..\Windows`,
  "C:/Windows",
];

it("refuses every path that is not one plain folder of the person's own work", () => {
  const locations = {
    system: [String.raw`C:\Windows`, String.raw`C:\ProgramData`],
    personal: [home],
  };
  expect(
    [...REFUSED_PATHS, home].filter((path) => !Folders.defenderFolderProblem(path, locations)),
  ).toEqual([]);
  expect(Folders.defenderFolderProblem(String.raw`${home}\Bücher & $(x); y`, locations)).toBeNull();
});

const onWindows = HostProcess.Platform.defaultValue() === "win32";

const runPowerShell = Effect.fnUntraced(function* (
  script: string,
  variables: Readonly<Record<string, string>> = {},
) {
  const handle = yield* ChildProcess.make(
    windowsPowerShellPath(HostProcess.Environment.defaultValue()),
    ["-NoProfile", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    { env: variables, extendEnv: true, windowsHide: true },
  );
  const [output, code] = yield* Effect.all(
    [handle.stdout.pipe(Stream.decodeText, Stream.mkString), handle.exitCode],
    { concurrency: "unbounded" },
  );
  return { output, code: Number(code) };
}, Effect.scoped);

/** The real script in its check mode, which reads and changes nothing. One answer for each path. */
const checkFolders = Effect.fnUntraced(function* (paths: ReadonlyArray<string>) {
  const text = Folders.changeArguments("check", paths);
  const script = text.slice(text.indexOf('"') + 1, -1);
  const { output, code } = yield* runPowerShell(script);
  return {
    answers: output
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(" ")[0]),
    code,
  };
});

/**
 * The real script, started as the app starts it but without the administrator prompt. Stand-ins
 * replace Defender's commands and the machine's registry, so no protection is changed.
 */
const changeFolders = Effect.fnUntraced(function* (
  mode: "add" | "remove",
  paths: ReadonlyArray<string>,
  standIn: { readonly list: string; readonly key: string },
) {
  const text = Folders.changeArguments(mode, paths)
    .replace(
      String.raw`Import-Module ($PSHOME + '\Modules\Defender\Defender.psd1')`,
      () => String.raw`$list = '${standIn.list}'
function Get-StandIn { return [pscustomobject]@{ ExclusionPath = [IO.File]::ReadAllLines($list) } }
function Add-StandIn($ExclusionPath) {
  if ($ExclusionPath.EndsWith('unwanted')) { throw 'no' }
  [IO.File]::AppendAllLines($list, [string[]]@($ExclusionPath))
}
function Remove-StandIn($ExclusionPath) {
  $rest = @([IO.File]::ReadAllLines($list) | Where-Object { $_ -ne $ExclusionPath })
  [IO.File]::WriteAllLines($list, [string[]]$rest)
}`,
    )
    .replaceAll(/Defender\\(Get|Add|Remove)-MpPreference/g, "$1-StandIn")
    .replace("OpenBaseKey('LocalMachine'", "OpenBaseKey('CurrentUser'")
    .replaceAll(String.raw`SOFTWARE\ConcordiaDefenderFolders`, () => standIn.key)
    .replace("if (-not $user.IsInRole(", () => "if ($false -and $user.IsInRole(");
  if (/MpPreference|Defender\\|OpenBaseKey\('LocalMachine/.test(text)) {
    throw new Error("A real command is left in the script.");
  }
  const launch = Folders.ELEVATE_SCRIPT.replace("'runas'", "'open'");
  if (launch.includes("runas")) throw new Error("This would ask for permission.");
  return (yield* runPowerShell(launch, { [Folders.ARGUMENTS_VARIABLE]: text })).code;
});

const makeFolders = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const made = yield* fileSystem.makeTempDirectoryScoped({ prefix: "concordia-defender-" });
  const base = NodeFS.realpathSync.native(made);
  const make = (name: string) =>
    Effect.as(fileSystem.makeDirectory(`${base}\\${name}`), `${base}\\${name}`);
  return { base, make };
});

describe.runIf(onWindows)("the elevated script", () => {
  it.live("lets a plain folder pass and refuses the rest", () =>
    Effect.gen(function* () {
      const { base, make } = yield* makeFolders;
      const good = yield* make("Bücher & $(exit 9); x");
      const link = `${base}\\link`;
      NodeFS.symlinkSync(String.raw`C:\Windows`, link, "junction");
      const refused = [
        ...REFUSED_PATHS,
        HostProcess.HomeDirectory.defaultValue(),
        link,
        `${link}\\Temp`,
        `${base}\\missing`,
      ];
      const checked = yield* checkFolders([good, ...refused]);
      expect(checked.answers).toHaveLength(refused.length + 1);
      expect(checked.answers.filter((answer) => answer === "ok")).toHaveLength(1);
      expect(checked.answers[0]).toBe("ok");
      expect(checked.code).toBe(Folders.CHANGE_EXIT.refused);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("notes only what it added and takes only that back", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const { base, make } = yield* makeFolders;
      const mine = yield* make("mine");
      const before = yield* make("before");
      const unwanted = yield* make("unwanted");
      const list = `${base}\\list.txt`;
      const standIn = { list, key: `SOFTWARE\\${base.split("\\").at(-1)}` };
      const excluded = Effect.map(fileSystem.readFileString(list), (text) =>
        text.trim().split(/\r?\n/),
      );
      yield* fileSystem.writeFileString(list, `${before}\r\n`);

      expect(yield* changeFolders("add", [mine, before, unwanted], standIn)).toBe(
        Folders.CHANGE_EXIT.incomplete,
      );
      expect(yield* excluded).toEqual([before, mine]);
      // `before` and `unwanted` are not in its record, so it leaves them as they are.
      expect(yield* changeFolders("remove", [mine, before, unwanted], standIn)).toBe(
        Folders.CHANGE_EXIT.done,
      );
      expect(yield* excluded).toEqual([before]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
