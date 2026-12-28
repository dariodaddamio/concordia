// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's symlink has no type argument, and Windows needs a junction to link without elevation.
import * as NodeFSP from "node:fs/promises";

import type { ProviderRulesController } from "@concordia/provider-core/server/rules";
import { spawnAndCollect } from "@concordia/provider-core/server/snapshotProbe";
import * as HostProcess from "@concordia/shared/HostProcess";
import { routineSpan } from "@concordia/shared/observability";
import { resolveCommandPaths, resolveSpawnCommand } from "@concordia/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

/** The rules program ran and refused, or could not finish. `detail` is its own short explanation. */
export class RulesProgramError extends Schema.TaggedError<RulesProgramError>()(
  "RulesProgramError",
  {
    detail: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

type Account = Pick<ProviderRulesController, "program" | "host" | "folder" | "searchPath">;

/** The program that holds a person's rules. Concordia ships none; without this there are no rules. */
export const configuredProgram = Effect.gen(function* () {
  const { CONCORDIA_RULES_PROGRAM: name } = yield* HostProcess.Environment;
  return name !== undefined && /^[a-z][\w-]*$/i.test(name) ? name : undefined;
});

export const displayName = (program: string) =>
  `${program.charAt(0).toUpperCase()}${program.slice(1)}`;

const Report = Schema.Struct({ provider: Schema.String, path: Schema.String });
const Refusal = Schema.Struct({ error: Schema.String });
const Version = Schema.Struct({ version: Schema.NonEmptyString });
const Status = Schema.Array(Schema.Struct({ ...Report.fields, present: Schema.Boolean }));
const Installed = Schema.Struct({
  hooks: Schema.Array(Schema.Struct({ ...Report.fields, status: Schema.String })),
});
const decode = <S extends Schema.Codec<unknown, unknown, never, never>>(schema: S) =>
  Schema.decodeOption(Schema.fromJsonString(schema));
const decodeRefusal = decode(Refusal);

// These name homes of other accounts and other agents, which must stay as they are.
const OTHER_HOMES = new Set([
  "HERMES_HOME",
  "HERMES_DATA_DIR_SUFFIX",
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
  "CONCORDIA_STATE_DIR",
]);

const environmentFor = Effect.fnUntraced(function* (account: Account) {
  const host = yield* HostProcess.Environment;
  const skillHome = `${account.program.replaceAll("-", "_").toUpperCase()}_SKILL_HOME`;
  const environment: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(host)) {
    const upper = name.toUpperCase();
    if (upper !== "PATH" && upper !== skillHome && !OTHER_HOMES.has(upper))
      environment[name] = value;
  }
  environment.PATH = account.searchPath ?? "";
  return environment;
});

/** The program's executable, looked up where the account's own hooks will look for it. */
export const locate = Effect.fn("RulesProgramCli.locate", { attributes: routineSpan })(function* (
  account: Account,
) {
  // Not the cached lookup: "Check again" right after installing it must find it.
  const [path = null] = yield* resolveCommandPaths(account.program, {
    env: yield* environmentFor(account),
    until: () => true,
  });
  return path;
});

// Terminal colors and line breaks have no place in a dialog.
const printable = (text: string) =>
  text
    .replace(/\u001b\[[0-9;]*m|[\u0000-\u001f]+/g, " ")
    .trim()
    .slice(0, 400);

const run = Effect.fnUntraced(function* <S extends Schema.Codec<unknown, unknown, never, never>>(
  account: Account,
  schema: S,
  args: ReadonlyArray<string>,
  cwd: string,
): Effect.fn.Return<S["Type"], RulesProgramError, ChildProcessSpawner.ChildProcessSpawner> {
  const environment = yield* environmentFor(account);
  const command = yield* resolveSpawnCommand(account.program, args, { env: environment });
  const result = yield* spawnAndCollect(
    account.program,
    ChildProcess.make(command.command, command.args, {
      cwd,
      env: environment,
      extendEnv: false,
      shell: command.shell,
    }),
  ).pipe(
    Effect.timeout("60 seconds"),
    Effect.mapError(
      (cause) =>
        new RulesProgramError({ detail: `${displayName(account.program)} did not finish.`, cause }),
    ),
  );
  const value = decode(schema)(result.stdout);
  if (Option.isSome(value)) return value.value;
  const refusal = decodeRefusal(result.stdout);
  return yield* new RulesProgramError({
    detail: Option.isSome(refusal)
      ? printable(refusal.value.error)
      : printable(result.stderr) ||
        `${displayName(account.program)} gave no answer Concordia understands.`,
  });
});

/**
 * Runs the program's `home <command>` for one account. That command also writes the hooks of every other
 * agent it finds under `--home`, and takes a folder of its own only for Codex. So it gets an empty
 * home that is removed afterwards; for Claude, that home's `.claude` is a link to the account.
 */
const runForAccount = Effect.fnUntraced(function* <
  S extends Schema.Codec<unknown, unknown, never, never>,
>(
  account: Account,
  schema: S,
  command: "install" | "status",
): Effect.fn.Return<
  S["Type"],
  RulesProgramError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path | Scope.Scope
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const failed = (cause: unknown) =>
    new RulesProgramError({
      detail: `Could not prepare a folder for ${displayName(account.program)}.`,
      cause,
    });
  const home = yield* fileSystem
    .makeTempDirectoryScoped({ prefix: "concordia-rules-" })
    .pipe(Effect.mapError(failed));
  if (account.host === "claude") {
    const link = path.join(home, ".claude");
    yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () => NodeFSP.symlink(account.folder, link, "junction"),
        catch: failed,
      }),
      // Before its parent goes, so nothing can follow the link into the account.
      () => Effect.promise(() => NodeFSP.unlink(link)).pipe(Effect.ignoreCause),
    );
  }
  return yield* run(
    account,
    schema,
    [
      "home",
      command,
      "--home",
      home,
      ...(account.host === "codex" ? ["--codex-home", account.folder] : []),
      "--json",
    ],
    home,
  );
});

export const version = Effect.fn("RulesProgramCli.version")(function* (account: Account) {
  const path = yield* Path.Path;
  const cwd = path.dirname(account.folder);
  return (yield* run(account, Version, ["version", "--json"], cwd)).version;
});

/** Whether every hook this version of the program wants is in the account. */
export const isComplete = Effect.fn("RulesProgramCli.isComplete")(function* (account: Account) {
  const reports = yield* runForAccount(account, Status, "status").pipe(Effect.scoped);
  return reports.find((report) => report.provider === account.host)?.present === true;
});

export const install = Effect.fn("RulesProgramCli.install")(function* (account: Account) {
  const { hooks } = yield* runForAccount(account, Installed, "install").pipe(Effect.scoped);
  const status = hooks.find((report) => report.provider === account.host)?.status;
  if (status === "written" || status === "unchanged") return;
  const name = displayName(account.program);
  return yield* new RulesProgramError({
    detail:
      status === "conflict"
        ? `${name} left this account's hooks file alone, because it holds hooks from somewhere else or cannot be read. Add the hooks of ${name} to it by hand, or move the file away.`
        : `${name} did not say whether it wrote the hooks.`,
  });
});
