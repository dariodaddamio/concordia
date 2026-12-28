import {
  ProviderDriverKind,
  type FoundAccount,
  type FoundApp,
  type ProviderInstanceId,
  type ServerSettings,
  resolveProviderInstanceEnabled,
} from "@concordia/contracts";
import { mergeProviderInstanceEnvironment } from "@concordia/provider-core/server/instanceEnvironment";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import type { ServerConfig } from "../config.ts";
import {
  folderAccounts,
  homesFolder,
  identify,
  resolveAccountFolders,
} from "./providerAccountFolder.ts";

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const CODEX = ProviderDriverKind.make("codex");
/** Runs Grok Build, for which an account of Cursor or Grok signs in. */
const CURSOR = ProviderDriverKind.make("cursor");
const ANTIGRAVITY = ProviderDriverKind.make("antigravity");
const driverOf = (name: string) => (/^\.?claude/i.test(name) ? CLAUDE : CODEX);

/** `.codex-2` and its like beside the default folder, and what Concordias name their own. */
const SIBLING = /^\.(?:claude|codex)[-_]?\d{1,4}$/;
/**
 * `.claude-work` and its like, which people make by hand. Other tools name their folders the same
 * way (`.claude-mem`), so such a folder counts only with a file of the provider's CLI in it, and
 * a kept copy of one does not count.
 */
const NAMED = /^\.?(?:claude|codex)(?:[-_.][0-9a-z][0-9a-z_.-]{0,63})?$/;
const COPY = /(?:^|[-_.])(?:backup|bak|copy|old|orig)\d*$/;
const LEFT_BY_CLI: ReadonlyMap<ProviderDriverKind, ReadonlySet<string>> = new Map([
  [CLAUDE, new Set([".credentials.json", ".claude.json", "projects"])],
  [CODEX, new Set(["auth.json", "sessions"])],
]);
/** What makes a folder without a dot, such as `claude-work`, an account and not a project. */
const SIGNED_IN_BY_CLI: ReadonlyMap<ProviderDriverKind, ReadonlySet<string>> = new Map([
  [CLAUDE, new Set([".credentials.json", ".claude.json"])],
  [CODEX, new Set(["auth.json"])],
]);
const OWN_HOME = /^(?:claude|codex)(?:-[0-9a-z]{1,32})?$/;

/** Name a folder that people keep an account or a sign-in in. */
export const FOLDER_VARIABLES = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME"] as const;

type Place = "default" | "sibling" | "named" | "home" | "olderHome" | "environment" | "chosen";

/** One way to a folder. `real` is where it must lead when no link takes it elsewhere. */
interface Candidate {
  readonly driver: ProviderDriverKind;
  readonly folder: string;
  readonly place: Place;
  readonly real: string;
}

export interface FoundAccountFolder extends Pick<
  FoundAccount,
  "id" | "driver" | "folder" | "linkedFrom" | "problem" | "inConcordia" | "usedBy" | "keepReason"
> {
  /** The folder without links. Every action works on this path. */
  readonly realFolder: string;
  /**
   * The accounts this folder stands for, not those that only share its chats. Running ones first.
   * A managed account counts too, although Concordia keeps its sign-in.
   */
  readonly signsIn: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly enabled: boolean;
  }>;
}

/** Where a Concordia from before `~/.concordia` kept its data on each system. */
function olderHomes(
  path: Path.Path,
  platform: NodeJS.Platform,
  home: string,
  environment: NodeJS.ProcessEnv,
) {
  const data =
    platform === "win32"
      ? environment.LOCALAPPDATA || path.join(home, "AppData", "Local")
      : platform === "darwin"
        ? path.join(home, "Library", "Application Support")
        : environment.XDG_DATA_HOME || path.join(home, ".local", "share");
  return path.join(data, "concordia", "homes");
}

/**
 * The Claude and Codex account folders in the places Concordia knows, and nowhere else: names are
 * matched in four folders, and only a folder with a matching name is listed. Looks at names and
 * links only.
 */
export const findAccountFolders = Effect.fn("foundAccountFolders.find")(function* (
  settings: Pick<ServerSettings, "providerInstances">,
  server: Pick<ServerConfig["Service"], "baseDir" | "stateDir">,
  hostEnvironment: NodeJS.ProcessEnv,
  /**
   * `FOLDER_VARIABLES` that only the person's own shell sets. The app does not run with them, so
   * they name folders to list and never the folder of an account it already has.
   */
  shellVariables: NodeJS.ProcessEnv = {},
): Effect.fn.Return<
  ReadonlyArray<FoundAccountFolder>,
  never,
  Digest.Digest | FileSystem.FileSystem | Path.Path
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const ignoresCase = platform === "win32" || platform === "darwin";
  const fold = (value: string) => (ignoresCase ? value.toLowerCase() : value);
  const realPath = (folder: string) =>
    fileSystem.realPath(folder).pipe(Effect.orElseSucceed(() => undefined));
  const list = (folder: string) =>
    fileSystem.readDirectory(folder).pipe(Effect.orElseSucceed(() => [] as string[]));

  const candidates: Candidate[] = [];
  const inFolder = Effect.fnUntraced(function* (
    /** A folder whose own real path is trusted, and the names below it that must not be links. */
    root: string,
    below: ReadonlyArray<string>,
    matches: (name: string) => Place | undefined,
    leftByCli = LEFT_BY_CLI,
  ) {
    const realRoot = yield* realPath(root);
    if (realRoot === undefined) return;
    const parent = path.join(root, ...below);
    for (const name of yield* list(parent)) {
      const place = matches(fold(name));
      if (place === undefined) continue;
      const driver = driverOf(name);
      const folder = path.join(parent, name);
      const real = path.join(realRoot, ...below, name);
      // Never through a link: what is in a folder elsewhere is not Concordia's to look at.
      if (
        place === "named" &&
        ((yield* realPath(folder)) !== real ||
          !(yield* list(folder)).some((entry) => leftByCli.get(driver)?.has(fold(entry))))
      ) {
        continue;
      }
      candidates.push({ driver, folder, place, real });
    }
  });
  yield* inFolder(home, [], (name) =>
    name === ".claude" || name === ".codex"
      ? "default"
      : SIBLING.test(name)
        ? "sibling"
        : name.startsWith(".") && NAMED.test(name) && !COPY.test(name)
          ? "named"
          : undefined,
  );
  yield* inFolder(
    home,
    [],
    (name) => (!name.startsWith(".") && NAMED.test(name) && !COPY.test(name) ? "named" : undefined),
    SIGNED_IN_BY_CLI,
  );
  yield* inFolder(path.join(home, ".config"), [], (name) =>
    NAMED.test(name) && !COPY.test(name) ? "named" : undefined,
  );
  const homes = homesFolder(path, server);
  yield* inFolder(path.dirname(homes), [path.basename(homes)], (name) =>
    OWN_HOME.test(name) ? "home" : undefined,
  );
  const older = olderHomes(path, platform, home, hostEnvironment);
  const olderData = path.dirname(older);
  yield* inFolder(
    path.dirname(olderData),
    [path.basename(olderData), path.basename(older)],
    (name) => (OWN_HOME.test(name) ? "olderHome" : undefined),
  );

  const named = Effect.fnUntraced(function* (
    driver: ProviderDriverKind,
    folder: string,
    place: "environment" | "chosen",
  ) {
    const parent = (yield* realPath(path.dirname(folder))) ?? path.dirname(folder);
    candidates.push({ driver, folder, place, real: path.join(parent, path.basename(folder)) });
  });
  const environment = yield* mergeProviderInstanceEnvironment(undefined, hostEnvironment);
  for (const [driver, value] of [
    [CLAUDE, environment.CLAUDE_CONFIG_DIR],
    [CODEX, environment.CODEX_HOME],
  ] as const) {
    if (value?.trim()) yield* named(driver, path.resolve(value.trim()), "environment");
  }
  for (const [driver, value] of [
    [CLAUDE, shellVariables.CLAUDE_CONFIG_DIR?.trim()],
    [CODEX, shellVariables.CODEX_HOME?.trim()],
  ] as const) {
    // A relative path means another folder in every terminal.
    if (value && path.isAbsolute(value)) yield* named(driver, path.resolve(value), "environment");
  }

  const users: Array<{
    readonly instanceId: ProviderInstanceId;
    readonly enabled: boolean;
    readonly key: string;
    readonly signsIn: boolean;
  }> = [];
  const keyOf = (folder: string) =>
    identify(folder).pipe(Effect.map(({ path: real, file }) => file ?? real));
  for (const [instanceId, instance] of folderAccounts(settings)) {
    const folders = yield* resolveAccountFolders(instance, hostEnvironment);
    if (folders === undefined) continue;
    const enabled = resolveProviderInstanceEnabled(instance);
    for (const { folder, signsIn } of [
      ...(folders.folder === undefined ? [] : [{ folder: folders.folder, signsIn: true }]),
      ...folders.otherFolders.map((folder) => ({ folder, signsIn: folders.folder === undefined })),
    ]) {
      yield* named(instance.driver, folder, "chosen");
      users.push({ instanceId, enabled, key: yield* keyOf(folder), signsIn });
    }
  }

  const groups = new Map<
    string,
    { readonly key: string; readonly real: string; readonly ways: Candidate[] }
  >();
  for (const candidate of candidates) {
    const real = yield* realPath(candidate.folder);
    // Not there, or a link to nothing.
    if (real === undefined) continue;
    const isFolder = yield* fileSystem.stat(real).pipe(
      Effect.map((info) => info.type === "Directory"),
      Effect.orElseSucceed(() => false),
    );
    if (!isFolder) continue;
    const key = yield* keyOf(real);
    const group = groups.get(`${candidate.driver}\n${key}`);
    if (group) group.ways.push(candidate);
    else groups.set(`${candidate.driver}\n${key}`, { key, real, ways: [candidate] });
  }

  const isWithin = (folder: string, other: string) =>
    fold(other) !== fold(folder) && fold(other).startsWith(fold(folder) + path.sep);
  const protectedPaths = [
    home,
    server.baseDir,
    server.stateDir,
    yield* HostProcess.WorkingDirectory,
  ];
  const realProtected = yield* Effect.forEach(protectedPaths, (folder) =>
    realPath(folder).pipe(Effect.map((real) => real ?? folder)),
  );

  const digest = yield* Digest.Digest;
  const found = yield* Effect.forEach([...groups.values()], ({ key, real, ways }) =>
    Effect.gen(function* () {
      const hash = yield* digest
        .digest(Digest.sha256, new TextEncoder().encode(`${ways[0]!.driver}\n${key}`))
        .pipe(Effect.orDie);
      const direct = ways.filter((way) => fold(way.real) === fold(real));
      const isDefault = ways.some((way) => way.place === "default");
      const users_ = users.filter((user) => user.key === key);
      // Concordia works in a folder someone chose for it, also through a link.
      const linkedElsewhere = users_.length === 0 && !direct.some((way) => way.place !== "chosen");
      const names = linkedElsewhere
        ? Option.some<string[]>([])
        : yield* fileSystem.readDirectory(real).pipe(Effect.option);
      const linksTo = yield* Effect.forEach(
        Option.getOrElse(names, () => []),
        (name) => {
          const entry = path.join(real, name);
          return fileSystem.readLink(entry).pipe(
            Effect.andThen(realPath(entry)),
            Effect.orElseSucceed(() => undefined),
          );
        },
      );
      const shown =
        ways.find((way) => way.place === "default") ??
        direct.find((way) => way.place !== "chosen") ??
        ways[0]!;
      return {
        id: Hex.encode(hash).slice(0, 32),
        real,
        ways,
        isDefault,
        shown,
        users: users_,
        problem: linkedElsewhere
          ? ("linkedElsewhere" as const)
          : Option.isNone(names)
            ? ("unreadable" as const)
            : null,
        // A variable names a folder on purpose, also one that looks like a numbered folder.
        removable:
          !ways.some((way) => way.place === "environment") &&
          direct.some((way) => ["sibling", "home", "olderHome"].includes(way.place)),
        inConcordia: direct.some((way) => way.place === "home"),
        linksTo: linksTo.filter((target) => target !== undefined),
      };
    }),
  );

  const order: ReadonlyArray<Place> = [
    "default",
    "environment",
    "sibling",
    "named",
    "olderHome",
    "home",
    "chosen",
  ];
  return found
    .map((account): FoundAccountFolder & { readonly rank: number } => {
      const { real, shown } = account;
      const holdsOthers =
        realProtected.some((folder) => fold(folder) === fold(real) || isWithin(real, folder)) ||
        found.some(
          (other) =>
            other !== account &&
            (fold(other.real) === fold(real) ||
              isWithin(real, other.real) ||
              other.linksTo.some(
                (target) => fold(target) === fold(real) || isWithin(real, target),
              )),
        );
      const signsIn = account.users
        .filter((user) => user.signsIn)
        .toSorted((a, b) => Number(b.enabled) - Number(a.enabled))
        .map(({ instanceId, enabled }) => ({ instanceId, enabled }));
      return {
        id: account.id,
        driver: shown.driver,
        folder: shown.folder,
        linkedFrom: [
          ...new Map(ways(account).map((folder) => [fold(folder), folder] as const)).values(),
        ].filter((folder) => fold(folder) !== fold(shown.folder)),
        realFolder: real,
        problem: account.problem,
        inConcordia: account.inConcordia,
        usedBy: [
          ...new Set([
            ...signsIn.map((user) => user.instanceId),
            ...account.users.map((user) => user.instanceId),
          ]),
        ],
        signsIn,
        keepReason: account.isDefault
          ? "default"
          : account.problem !== null
            ? "unreachable"
            : account.users.length > 0
              ? "concordia"
              : !account.removable
                ? "chosen"
                : holdsOthers
                  ? "shared"
                  : null,
        rank: order.indexOf(shown.place),
      };
    })
    .toSorted(
      (a, b) =>
        a.driver.localeCompare(b.driver) ||
        a.rank - b.rank ||
        a.folder.localeCompare(b.folder, "en", { numeric: true }),
    )
    .map(({ rank: _rank, ...account }) => account);
});

const ways = (account: { readonly ways: ReadonlyArray<Candidate> }) =>
  account.ways.map((way) => way.folder);

/**
 * Files that Cursor, Grok and Antigravity leave once someone uses them. Only whether they are there
 * is looked at. On macOS the sign-in itself can be in the Keychain, so a file beside it counts too.
 */
export const findOtherApps = Effect.fn("foundAccountFolders.findOtherApps")(function* (
  hostEnvironment: NodeJS.ProcessEnv,
): Effect.fn.Return<ReadonlyArray<FoundApp>, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const settings =
    platform === "win32"
      ? hostEnvironment.APPDATA || path.join(home, "AppData", "Roaming")
      : platform === "darwin"
        ? path.join(home, "Library", "Application Support")
        : hostEnvironment.XDG_CONFIG_HOME || path.join(home, ".config");
  const editorState = (name: string) =>
    path.join(settings, name, "User", "globalStorage", "state.vscdb");
  const places = {
    cursor: [
      // The command line tool, then the editor.
      path.join(settings, platform === "linux" ? "cursor" : "Cursor", "auth.json"),
      path.join(home, ".cursor", "auth.json"),
      path.join(home, ".cursor", "cli-config.json"),
      editorState("Cursor"),
    ],
    grok: [path.join(hostEnvironment.GROK_HOME?.trim() || path.join(home, ".grok"), "auth.json")],
    antigravity: [
      editorState("Antigravity"),
      editorState("Antigravity IDE"),
      // Not the folders alone, because installing the command line tool makes one too.
      ...["antigravity", "antigravity-ide", "antigravity-cli"].map((name) =>
        path.join(home, ".gemini", name, "conversations"),
      ),
    ],
  } as const;
  const found: FoundApp[] = [];
  for (const app of ["cursor", "grok", "antigravity"] as const) {
    for (const file of places[app]) {
      if (!(yield* fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false)))) continue;
      found.push({ app, driver: app === "antigravity" ? ANTIGRAVITY : CURSOR });
      break;
    }
  }
  return found;
});
