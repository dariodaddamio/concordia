import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type FoundAccount,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@concordia/contracts";
import * as SecretResolver from "@concordia/secret-provider-core/server/SecretResolver";
import { accountOrder } from "@concordia/shared/accountSwitch";
import * as HostProcess from "@concordia/shared/HostProcess";
import { WindowsShellEnvironment } from "@concordia/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as RecycleBin from "../process/RecycleBin.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as Settings from "../serverSettings.ts";
import { isLinkedInto } from "./accountFolderLinks.ts";
import * as FoundAccounts from "./FoundAccounts.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const CODEX = ProviderDriverKind.make("codex");
const FIRST_CLAUDE = ProviderInstanceId.make("claudeAgent");
const FIRST_CODEX = ProviderInstanceId.make("codex");
const thisPlatform = HostProcess.Platform.defaultValue();

// Each fake says who is signed in from a file `who` beside the login, and logs the folder it was
// given.
const FAKE_CLAUDE = `#!/bin/sh
echo "$CLAUDE_CONFIG_DIR|$*|\${CLAUDE_CODE_OAUTH_TOKEN-none}" >> "$FAKE_LOG"
[ -e "$CLAUDE_CONFIG_DIR/broken" ] && { echo "Segmentation fault"; exit 139; }
[ -e "$CLAUDE_CONFIG_DIR/who" ] || { echo '{"loggedIn":false}'; exit 1; }
echo "{\\"loggedIn\\":true,\\"email\\":\\"$(cat "$CLAUDE_CONFIG_DIR/who")\\"}"
`;
const FAKE_CODEX = `#!${process.execPath}
const fs = require("node:fs");
const home = process.env.CODEX_HOME;
fs.appendFileSync(process.env.FAKE_LOG, home + "|" + process.argv.slice(2).join(" ") + "|" + (process.env.OPENAI_API_KEY ?? "none") + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (id === undefined) return;
  const email = fs.existsSync(home + "/who") ? fs.readFileSync(home + "/who", "utf8") : null;
  const result = method === "initialize"
    ? { userAgent: "fake/1.0.0", codexHome: home, platformFamily: "unix", platformOs: "linux" }
    : { account: email && { type: "chatgpt", email, planType: "pro" }, requiresOpenaiAuth: true };
  console.log(JSON.stringify({ id, result }));
});
`;

const layerNode = Layer.merge(NodeServices.layer, NodeCrypto.layer);

interface SetUp {
  readonly platform?: NodeJS.Platform;
  readonly environment?: (home: string) => NodeJS.ProcessEnv;
  readonly accounts?: (home: string) => Record<string, ProviderInstanceConfig>;
  readonly withoutCli?: boolean;
  /** What only the profile of the person's shell sets. */
  readonly shellProfile?: (home: string) => Record<string, string>;
}

/** A made-up user with made-up commands. Nothing here reaches the real home folder. */
const setUp = Effect.fn(function* (options: SetUp = {}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "concordia-found-" }),
  );
  const home = path.join(root, "user");
  yield* fileSystem.makeDirectory(home);
  const log = path.join(root, "runs.log");
  yield* fileSystem.writeFileString(log, "");
  const command = (name: string) => path.join(root, name);
  if (options.withoutCli !== true) {
    yield* fileSystem.writeFileString(command("claude"), FAKE_CLAUDE, { mode: 0o755 });
    yield* fileSystem.writeFileString(command("codex"), FAKE_CODEX, { mode: 0o755 });
  }
  const shellProfile = options.shellProfile?.(home) ?? {};
  const exports = Object.entries(shellProfile).map(([name, value]) => `export ${name}='${value}'`);
  yield* fileSystem.writeFileString(
    command("sh"),
    ["#!/bin/sh", ...exports, 'exec /bin/sh -c "$2"', ""].join("\n"),
    { mode: 0o755 },
  );
  const environment = {
    PATH: "/usr/bin:/bin",
    SHELL: command("sh"),
    HOME: home,
    FAKE_LOG: log,
    CLAUDE_CODE_OAUTH_TOKEN: "server-login",
    OPENAI_API_KEY: "server-login",
    ...options.environment?.(home),
  };
  const first = (driver: ProviderDriverKind): ProviderInstanceConfig => ({
    driver,
    config: { binaryPath: command(driver === CLAUDE ? "claude" : "codex") },
  });
  const context = yield* Layer.build(
    FoundAccounts.layer.pipe(
      Layer.provideMerge(RecycleBin.layer),
      Layer.provideMerge(ProcessRunner.layer),
      Layer.provideMerge(
        Settings.ServerSettingsService.layerTest({
          providerInstances: {
            [FIRST_CLAUDE]: first(CLAUDE),
            [FIRST_CODEX]: first(CODEX),
            ...options.accounts?.(home),
          },
        }),
      ),
      Layer.provideMerge(ServerConfig.layerTest(root, path.join(home, ".concordia"))),
      Layer.provideMerge(
        Layer.effect(
          ProviderInstanceRegistry.ProviderInstanceRegistry,
          ProviderInstanceRegistry.makeProviderInstanceRegistry<never>({
            drivers: [],
            configMap: {},
          }).pipe(Effect.map(({ registry }) => registry)),
        ).pipe(
          Layer.provide(SecretResolver.layer({ drivers: [], secretProviders: Effect.succeed({}) })),
        ),
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          layerNode,
          Layer.succeed(HostProcess.HomeDirectory, home),
          Layer.succeed(HostProcess.Environment, environment),
          Layer.succeed(HostProcess.Platform, options.platform ?? thisPlatform),
          Layer.succeed(WindowsShellEnvironment, () => Effect.succeed(shellProfile)),
        ),
      ),
    ),
  );
  const service = yield* Effect.service(FoundAccounts.FoundAccounts).pipe(Effect.provide(context));
  const settings = yield* Effect.service(Settings.ServerSettingsService).pipe(
    Effect.provide(context),
  );

  /** An account folder with a login, a chat from 1 May 2026, and the email its CLI reports. */
  const account = Effect.fn(function* (folder: string, email?: string) {
    const real = path.join(home, folder);
    const chats = path.join(real, /claude/i.test(folder) ? "projects" : "sessions");
    yield* fileSystem.makeDirectory(chats, { recursive: true });
    const chat = path.join(chats, "chat.jsonl");
    yield* fileSystem.writeFileString(chat, "x".repeat(1000));
    yield* fileSystem.utimes(chat, 1_777_636_800, 1_777_636_800);
    if (email !== undefined) yield* fileSystem.writeFileString(path.join(real, "who"), email);
    return real;
  });
  const isDone = (accounts: ReadonlyArray<FoundAccount>) =>
    accounts.every(({ problem, size }) => problem !== null || size !== null);
  const listUntil = (matches: (accounts: ReadonlyArray<FoundAccount>) => boolean) =>
    service.subscribe.pipe(
      Stream.map(({ accounts }) => accounts),
      Stream.filter(matches),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  const list = listUntil(isDone);
  const find = Effect.fn(function* (folder: string) {
    const found = (yield* list).find((entry) => entry.folder === path.join(home, folder));
    assert.isDefined(found, folder);
    return found!;
  });
  const checkSignIn = (folder: string) =>
    find(folder).pipe(Effect.flatMap(({ id }) => service.checkSignIn({ accountId: id })));
  const remove = (folder: string) =>
    find(folder).pipe(Effect.flatMap(({ id }) => service.remove({ accountId: id })));
  const refusal = (folder: string) =>
    remove(folder).pipe(
      Effect.flip,
      Effect.map((error) => error.reason),
    );
  return {
    fileSystem,
    path,
    root,
    home,
    service,
    settings,
    account,
    list,
    listUntil,
    find,
    checkSignIn,
    remove,
    refusal,
    runs: fileSystem.readFileString(log),
    inHome: (accounts: ReadonlyArray<FoundAccount>) =>
      accounts.map(({ folder }) => path.relative(home, folder).replaceAll("\\", "/")),
  };
});

/** Opening this blocks for ever, so a test that ends proves nobody tried to read the login. */
const unreadableLogin = Effect.fn(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const code = yield* spawner.exitCode(ChildProcess.make("mkfifo", [file]));
  assert.strictEqual(Number(code), 0);
});

// The fake commands are scripts for /bin/sh.
describe.skipIf(thisPlatform === "win32")("found accounts", () => {
  it.live("lists five folders from three tools and reads no login", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      const older = ".local/share/concordia/homes/claude-2";
      for (const [folder, email] of [
        [".claude", "sam@example.org"],
        [".codex", "sam@example.org"],
        [".codex-2", "work@example.org"],
        [".codex-3", "work@example.org"],
        [older, undefined],
      ] as const) {
        const real = yield* h.account(folder, email);
        const login = folder.includes("claude") ? ".credentials.json" : "auth.json";
        yield* unreadableLogin(h.path.join(real, login));
      }
      const accounts = yield* h.list;
      assert.deepStrictEqual(h.inHome(accounts), [
        ".claude",
        older,
        ".codex",
        ".codex-2",
        ".codex-3",
      ]);
      // The commands write files of their own, so looking at the list must not start one.
      assert.strictEqual(yield* h.runs, "");
      const [claude, unused, codex, second, third] = accounts as [
        FoundAccount,
        FoundAccount,
        FoundAccount,
        FoundAccount,
        FoundAccount,
      ];
      assert.deepStrictEqual(
        [claude.usedBy, claude.signIn],
        [[FIRST_CLAUDE], { status: "concordia" }],
      );
      assert.deepStrictEqual(codex.usedBy, [FIRST_CODEX]);
      assert.deepStrictEqual(unused.signIn, { status: "unchecked" });
      assert.deepInclude(second, {
        usedBy: [],
        signIn: { status: "unchecked" },
        size: { bytes: 1000 + "work@example.org".length, complete: true },
        lastUsedAt: "2026-05-01T12:00:00.000Z",
        keepReason: null,
      });
      assert.deepStrictEqual(third.signIn, second.signIn);
      assert.deepStrictEqual(yield* h.checkSignIn(older), { status: "signedOut" });
      for (const folder of [".codex-2", ".codex-3"]) {
        const signedIn = { status: "signedIn", email: "work@example.org" } as const;
        assert.deepStrictEqual(yield* h.checkSignIn(folder), signedIn);
      }
      assert.deepStrictEqual(yield* h.checkSignIn(".codex"), { status: "concordia" });
      // The answer is about the folder, so no login of the server itself may reach the command.
      const runs = (yield* h.runs).trim().split("\n");
      assert.lengthOf(runs, 3);
      for (const run of runs) assert.match(run, /\|none$/);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("works with an empty computer and with twelve accounts", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      assert.isEmpty(yield* h.list);
      const numbers = Array.from({ length: 12 }, (_, index) => index + 2);
      for (const number of numbers) yield* h.account(`.codex-${number}`, `${number}@example.org`);
      const accounts = yield* h.list;
      assert.deepStrictEqual(
        h.inHome(accounts),
        numbers.map((number) => `.codex-${number}`),
      );
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("finds folders with names of their own, and Cursor and Grok, but not other tools", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      for (const folder of [
        ".claude-work",
        ".claude_studio",
        ".codex-personal",
        ".config/claude",
        "claude-private",
      ]) {
        yield* h.account(folder, "sam@example.org");
      }
      // The folder of another tool that is named after Claude.
      yield* h.fileSystem.makeDirectory(h.path.join(h.home, ".claude-mem", "logs"), {
        recursive: true,
      });
      yield* h.fileSystem.writeFileString(
        h.path.join(h.home, "claude-private", ".credentials.json"),
        "",
      );
      // A project, not an account.
      yield* h.account("codex-experiments");
      assert.sameMembers(h.inHome(yield* h.list), [
        ".claude-work",
        ".claude_studio",
        ".codex-personal",
        ".config/claude",
        "claude-private",
      ]);
      // Someone made them for a reason that Concordia does not know.
      assert.strictEqual(yield* h.refusal(".claude-work"), "chosen");

      const apps = h.service.subscribe.pipe(
        Stream.map((found) => found.apps?.map(({ app }) => app)),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      assert.deepStrictEqual(yield* apps, []);
      for (const folder of [".grok", ".cursor"]) {
        yield* h.fileSystem.makeDirectory(h.path.join(h.home, folder));
        yield* unreadableLogin(h.path.join(h.home, folder, "auth.json"));
      }
      assert.deepStrictEqual(yield* apps, ["cursor", "grok"]);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("says what it could not find out", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      const broken = yield* h.account(".claude-2");
      yield* h.fileSystem.writeFileString(h.path.join(broken, "broken"), "");
      yield* h.fileSystem.writeFileString(h.path.join(h.home, ".claude-3"), "not a folder");
      assert.deepStrictEqual(h.inHome(yield* h.list), [".claude-2"]);
      assert.deepStrictEqual(yield* h.checkSignIn(".claude-2"), { status: "failed" });

      const without = yield* setUp({ withoutCli: true });
      for (const folder of [".claude-2", ".codex-2"]) {
        yield* without.account(folder, "sam@example.org");
        assert.deepStrictEqual(yield* without.checkSignIn(folder), { status: "cliMissing" });
      }
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("never follows a link out of the known places", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      const outside = h.path.join(h.root, "elsewhere");
      yield* h.fileSystem.makeDirectory(outside);
      yield* h.fileSystem.writeFileString(h.path.join(outside, "who"), "other@example.org");
      yield* h.fileSystem.symlink(outside, h.path.join(h.home, ".codex-2"));
      yield* h.fileSystem.symlink("/nowhere", h.path.join(h.home, ".codex-3"));
      yield* h.account(".codex", "sam@example.org");
      yield* h.fileSystem.symlink(".codex", h.path.join(h.home, ".codex-4"));
      // Also when the link is one folder up.
      yield* h.fileSystem.makeDirectory(h.path.join(outside, "homes", "claude-2"), {
        recursive: true,
      });
      yield* h.fileSystem.makeDirectory(h.path.join(h.home, ".local", "share"), {
        recursive: true,
      });
      yield* h.fileSystem.symlink(outside, h.path.join(h.home, ".local", "share", "concordia"));

      const accounts = yield* h.list;
      assert.deepStrictEqual(
        accounts.map(({ folder, linkedFrom, problem }) => [
          h.path.basename(folder),
          h.inHome(linkedFrom.map((from) => ({ folder: from }) as FoundAccount)),
          problem,
        ]),
        [
          ["claude-2", [], "linkedElsewhere"],
          [".codex", [".codex-4"], null],
          [".codex-2", [], "linkedElsewhere"],
        ],
      );
      assert.strictEqual(yield* h.refusal(".codex-2"), "unreachable");
      const { id } = yield* h.find(".codex-2");
      const used = yield* Effect.flip(h.service.use({ accountId: id, displayName: "Work" }));
      assert.strictEqual(used.reason, "unreachable");
      const checked = yield* Effect.flip(h.service.checkSignIn({ accountId: id }));
      assert.strictEqual(checked.reason, "unreachable");
      assert.notInclude(yield* h.runs, "elsewhere");
      assert.isTrue(yield* h.fileSystem.exists(h.path.join(outside, "who")));

      // A link that takes a folder's place after the list was read.
      const real = yield* h.account(".codex-5", "work@example.org");
      const before = yield* h.find(".codex-5");
      yield* h.fileSystem.remove(real, { recursive: true });
      yield* h.fileSystem.symlink(outside, real);
      const swapped = yield* Effect.flip(h.service.remove({ accountId: before.id }));
      assert.strictEqual(swapped.reason, "gone");
      assert.isTrue(yield* h.fileSystem.exists(h.path.join(outside, "who")));
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("works in a found folder without changing it, once, and can turn it on again", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      const folder = yield* h.account(".codex-2", "work@example.org");
      const before = yield* h.fileSystem.readDirectory(folder, { recursive: true });
      const { id } = yield* h.find(".codex-2");
      const use = h.service.use({ accountId: id, displayName: "Work" });
      const [first, again] = yield* Effect.all([use, use], { concurrency: "unbounded" });
      assert.strictEqual(first.instanceId, again.instanceId);
      assert.deepStrictEqual(
        yield* h.fileSystem.readDirectory(folder, { recursive: true }),
        before,
      );
      const saved = yield* h.settings.getSettings;
      assert.include(accountOrder(saved, CODEX), first.instanceId);
      assert.deepStrictEqual(saved.providerInstances[first.instanceId], {
        driver: CODEX,
        enabled: true,
        accountSetup: "done",
        displayName: "Work",
        config: {
          setupMode: "existing",
          binaryPath: h.path.join(h.root, "codex"),
          homePath: folder,
        },
      });

      yield* h.settings.updateProviderInstance({
        operation: "upsert",
        instanceId: first.instanceId,
        instance: { ...saved.providerInstances[first.instanceId]!, enabled: false },
      });
      assert.strictEqual((yield* h.checkSignIn(".codex-2")).email, "work@example.org");
      assert.strictEqual((yield* use).instanceId, first.instanceId);
      const { providerInstances } = yield* h.settings.getSettings;
      assert.isTrue(providerInstances[first.instanceId]!.enabled);
      assert.lengthOf(Object.keys(providerInstances), 3);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("turns a managed Codex account on again instead of adding another", () =>
    Effect.gen(function* () {
      const id = ProviderInstanceId.make("codex_managed");
      const h = yield* setUp({
        accounts: (home) => ({
          codex_managed: {
            driver: CODEX,
            enabled: false,
            config: { setupMode: "managed", homePath: `${home}/.codex-8` },
          },
        }),
      });
      yield* h.account(".codex-8");
      const found = yield* h.find(".codex-8");
      assert.deepStrictEqual(found.usedBy, [id]);
      const used = yield* h.service.use({ accountId: found.id, displayName: "Work" });
      assert.strictEqual(used.instanceId, id);
      const { providerInstances } = yield* h.settings.getSettings;
      assert.sameMembers(Object.keys(providerInstances), [FIRST_CLAUDE, FIRST_CODEX, id]);
      assert.isTrue(providerInstances[id]!.enabled);
      assert.deepStrictEqual((yield* h.find(".codex-8")).signIn, { status: "concordia" });
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("removes only a folder that nothing needs", () =>
    Effect.gen(function* () {
      const h = yield* setUp({
        environment: (home) => ({
          CLAUDE_CONFIG_DIR: `${home}/chosen`,
          CODEX_HOME: `${home}/.codex-7`,
        }),
        accounts: (home) => ({
          // The first Claude account works elsewhere, so nothing in Concordia uses ~/.claude.
          claudeAgent: { driver: CLAUDE, config: { homePath: `${home}/.claude-2` } },
          codex: { driver: CODEX, config: { homePath: `${home}/.codex` } },
          codex_managed: {
            driver: CODEX,
            config: {
              setupMode: "managed",
              homePath: `${home}/.codex-8`,
              shadowHomePath: `${home}/.codex-9`,
            },
          },
          codex_off: { driver: CODEX, enabled: false, config: { homePath: `${home}/.codex-2` } },
          codex_shadow: {
            driver: CODEX,
            config: { homePath: `${home}/.codex-3`, shadowHomePath: `${home}/.codex-4` },
          },
        }),
      });
      const numbered = [2, 3, 4, 7, 8, 9].map((number) => `.codex-${number}`);
      for (const folder of [".claude", ".claude-2", "chosen", ...numbered]) {
        yield* h.account(folder);
      }
      // Another tool's folder that keeps its chats in .codex-5.
      const shared = yield* h.account(".codex-5");
      yield* h.fileSystem.makeDirectory(h.path.join(h.home, ".codex-6"));
      yield* h.fileSystem.symlink(
        h.path.join(shared, "sessions"),
        h.path.join(h.home, ".codex-6", "sessions"),
      );
      for (const [folder, reason] of [
        [".claude", "default"],
        [".claude-2", "concordia"],
        [".codex-2", "concordia"],
        [".codex-3", "concordia"],
        [".codex-4", "concordia"],
        [".codex-5", "shared"],
        ["chosen", "chosen"],
        // Named in CODEX_HOME, although the name is one of the numbered ones.
        [".codex-7", "chosen"],
        [".codex-8", "concordia"],
        [".codex-9", "concordia"],
      ] as const) {
        assert.strictEqual((yield* h.find(folder)).keepReason, reason, folder);
        assert.strictEqual(yield* h.refusal(folder), reason, folder);
        assert.isTrue(yield* h.fileSystem.exists(h.path.join(h.home, folder)), folder);
      }
      const managed = [ProviderInstanceId.make("codex_managed")];
      assert.deepStrictEqual((yield* h.find(".codex-8")).usedBy, managed);

      yield* h.remove(".codex-6");
      const trash = h.path.join(h.home, ".local", "share", "Trash", "files");
      if (thisPlatform === "linux") {
        assert.deepStrictEqual(yield* h.fileSystem.readDirectory(trash), [".codex-6"]);
      }
      assert.isTrue(yield* h.fileSystem.exists(h.path.join(shared, "sessions", "chat.jsonl")));
      yield* h.remove(".codex-5");
      assert.isFalse(yield* h.fileSystem.exists(shared));
      const gone = yield* Effect.flip(h.service.remove({ accountId: "0".repeat(32) }));
      assert.strictEqual(gone.reason, "gone");
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("keeps a folder that a link deep in another account leads into", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      const { fileSystem, path } = h;
      const target = yield* h.account(".claude-2");
      const skill = path.join(target, "skills", "mine");
      yield* fileSystem.makeDirectory(skill, { recursive: true });
      yield* fileSystem.symlink(skill, path.join(target, "skills", "own"));
      const links = path.join(yield* h.account(".claude"), "plugins", "a", "b");
      yield* fileSystem.makeDirectory(links, { recursive: true });
      const link = path.join(links, "mine");
      // To a folder, to a file that is not there yet, and through the folder to somewhere else.
      yield* fileSystem.symlink(h.root, path.join(target, "out"));
      for (const to of [skill, path.join(target, "later.json"), path.join(target, "out", "user")]) {
        yield* fileSystem.symlink(to, link);
        assert.strictEqual(yield* h.refusal(".claude-2"), "shared", to);
        yield* fileSystem.remove(link);
      }
      assert.isTrue(yield* fileSystem.exists(skill));
      const others = [path.join(h.home, ".claude")];
      assert.isUndefined(yield* isLinkedInto(target, others, { entries: 2, milliseconds: 60_000 }));
      yield* h.remove(".claude-2");
      assert.isFalse(yield* fileSystem.exists(target));
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live("waits until no program uses the folder", () =>
    Effect.gen(function* () {
      const h = yield* setUp();
      const codex = yield* h.account(".codex-2", "work@example.org");
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* h.fileSystem.open(h.path.join(codex, "who"), { flag: "r" });
          assert.strictEqual(yield* h.refusal(".codex-2"), "inUse");
        }),
      );
      const claude = yield* h.account(".claude-2", "work@example.org");
      const session = h.path.join(claude, "sessions", `${process.pid}.json`);
      yield* h.fileSystem.makeDirectory(h.path.dirname(session));
      yield* h.fileSystem.writeFileString(session, "{}");
      assert.strictEqual(yield* h.refusal(".claude-2"), "inUse");
      assert.isTrue(yield* h.fileSystem.exists(claude));
      // One that crashed: no process has this number.
      yield* h.fileSystem.rename(session, h.path.join(claude, "sessions", "999999999.json"));
      yield* h.remove(".claude-2");
      yield* h.remove(".codex-2");
      assert.isEmpty(yield* h.list);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live.each([
    ["win32", "AppData/Roaming/Cursor", "AppData/Roaming/Antigravity"],
    ["darwin", ".cursor", "Library/Application Support/Antigravity IDE"],
    ["linux", ".config/cursor", ".config/Antigravity"],
  ] as const)("finds every account of a busy %s computer", ([platform, cursor, antigravity]) =>
    Effect.gen(function* () {
      const h = yield* setUp({
        platform,
        withoutCli: true,
        environment: () => ({ APPDATA: undefined, XDG_CONFIG_HOME: undefined }),
        shellProfile: (home) => ({
          CLAUDE_CONFIG_DIR: `${home}/tools/second`,
          CODEX_HOME: "relative",
          GROK_HOME: `${home}/tools/grok`,
        }),
      });
      const folders = [".claude", "tools/second", ".codex", ".codex-2", ".codex-3"];
      for (const folder of folders) yield* h.account(folder);
      for (const login of [
        `${cursor}/${platform === "darwin" ? "cli-config.json" : "auth.json"}`,
        "tools/grok/auth.json",
        `${antigravity}/User/globalStorage/state.vscdb`,
      ]) {
        const file = h.path.join(h.home, login);
        yield* h.fileSystem.makeDirectory(h.path.dirname(file), { recursive: true });
        yield* unreadableLogin(file);
      }
      const found = yield* h.service.subscribe.pipe(
        Stream.filter(({ accounts, apps }) => accounts.length === 5 && apps?.length === 3),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      assert.deepStrictEqual(h.inHome(found.accounts), folders);
      assert.deepStrictEqual(
        found.apps?.map(({ app }) => app),
        ["cursor", "grok", "antigravity"],
      );
      // The app itself does not run with the shell's variable, so its first account stays in place.
      assert.deepStrictEqual(
        found.accounts.map(({ usedBy }) => usedBy),
        [[FIRST_CLAUDE], [], [FIRST_CODEX], [], []],
      );
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );
});

describe("known places", () => {
  it.live.each([
    ["win32", "AppData/Local/concordia/homes/claude-2"],
    ["darwin", "Library/Application Support/concordia/homes/claude-2"],
    ["linux", ".local/share/concordia/homes/claude-2"],
  ] as const)("knows where %s keeps account folders", ([platform, older]) =>
    Effect.gen(function* () {
      const h = yield* setUp({
        platform,
        withoutCli: true,
        environment: (home) => ({
          LOCALAPPDATA: `${home}/AppData/Local`,
          CODEX_HOME: `${home}/tools/codex`,
        }),
      });
      const own = ".concordia/homes/codex-0123456789ab";
      const others = [
        "AppData/Local/concordia/homes/claude-2",
        "Library/Application Support/concordia/homes/claude-2",
        ".local/share/concordia/homes/claude-2",
        ".concordia/homes/notes",
        ".codex-backup",
        "projects/.codex-2",
      ];
      for (const folder of [older, own, ".Codex-3", "tools/codex", ...others]) {
        yield* h.account(folder);
      }
      const accounts = yield* h.list;
      const ignoresCase = platform !== "linux";
      assert.deepStrictEqual(h.inHome(accounts), [
        older,
        "tools/codex",
        ...(ignoresCase ? [".Codex-3"] : []),
        own,
      ]);
      assert.deepStrictEqual(
        accounts.filter((account) => account.inConcordia).map(({ folder }) => folder),
        [h.path.join(h.home, own)],
      );
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );

  it.live.skipIf(thisPlatform === "linux")("knows a folder in another letter case", () =>
    Effect.gen(function* () {
      const h = yield* setUp({
        withoutCli: true,
        accounts: (home) => ({
          codex_2: { driver: CODEX, config: { homePath: `${home}/.CODEX-2` } },
        }),
      });
      yield* h.account(".codex-2");
      const accounts = yield* h.list;
      assert.deepStrictEqual(h.inHome(accounts), [".codex-2"]);
      assert.deepStrictEqual(accounts[0]!.usedBy, [ProviderInstanceId.make("codex_2")]);
    }).pipe(Effect.scoped, Effect.provide(layerNode)),
  );
});
