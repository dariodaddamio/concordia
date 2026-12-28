import type {
  DefenderFolders,
  DefenderFoldersChange,
  DefenderFoldersChangeResult,
  DefenderStatus,
} from "@concordia/contracts";
import * as HostProcess from "@concordia/shared/HostProcess";
import { windowsPowerShellPath } from "@concordia/shared/windowsSystem";
import * as Context from "effect/Context";
import { normalizeProjectPathForComparison } from "@concordia/shared/path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import { managedWorktreesDirectories } from "../worktreesDirectory.ts";
import * as Folders from "./windowsDefenderFolders.ts";

export class WindowsDefender extends Context.Service<
  WindowsDefender,
  {
    readonly read: (includeDetails: boolean) => Effect.Effect<DefenderStatus>;
    /** Null where Defender does not run, or when Windows did not answer. */
    readonly folders: Effect.Effect<DefenderFolders | null>;
    /**
     * Only for a person in the interface. An agent installs the packages that Defender checks, so
     * it must not choose what stays unchecked: no MCP tool, CLI command or scheduled task calls this.
     */
    readonly changeFolders: (
      input: DefenderFoldersChange,
    ) => Effect.Effect<DefenderFoldersChangeResult>;
  }
>()("concordia/resourceTelemetry/WindowsDefender") {}

const STATUS_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSModuleAutoLoadingPreference = 'None'
function Test-DefenderPolicy {
  $policies = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\Policies\Microsoft\Windows Defender')
  if ($null -ne $policies) {
    try {
      if ($policies.ValueCount -gt 0) { return $true }
      $exclusions = $policies.OpenSubKey('Exclusions')
      if ($null -ne $exclusions) {
        try {
          if ($exclusions.ValueCount -gt 0 -or $exclusions.SubKeyCount -gt 0) { return $true }
        } finally { $exclusions.Dispose() }
      }
    } finally { $policies.Dispose() }
  }
  $atp = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\Microsoft\Windows Advanced Threat Protection\Status')
  if ($null -ne $atp) {
    try { return ($atp.GetValue('OnboardingState') -eq 1) }
    finally { $atp.Dispose() }
  }
  return $false
}
Import-Module "$PSHOME\Modules\Defender\Defender.psd1"
$status = Defender\Get-MpComputerStatus
[Console]::WriteLine($status.AMRunningMode)
[Console]::WriteLine($status.AntivirusEnabled)
[Console]::WriteLine($status.RealTimeProtectionEnabled)
try { [Console]::WriteLine((Test-DefenderPolicy)) }
catch { [Console]::WriteLine('Unknown') }`;

const unknownStatus = { status: "unknown", detail: null } as const;

function parseDefenderStatus(output: string): {
  readonly status: Extract<DefenderStatus, "active" | "inactive" | "unknown">;
  readonly detail: Extract<DefenderStatus, "other-antivirus" | "managed"> | null;
} {
  const [mode, antivirus, realTime, policy, ...extra] = output.trimEnd().split(/\r?\n/);
  if (
    (antivirus !== "True" && antivirus !== "False") ||
    (realTime !== "True" && realTime !== "False") ||
    (policy !== "True" && policy !== "False" && policy !== "Unknown") ||
    extra.length !== 0
  ) {
    return unknownStatus;
  }
  return {
    status:
      mode === "Normal" && antivirus === "True" && realTime === "True" ? "active" : "inactive",
    detail:
      mode === "Passive" || mode === "SxS Passive Mode"
        ? "other-antivirus"
        : policy === "True" || mode === "EDR Block Mode"
          ? "managed"
          : null,
  };
}

const OUTCOMES = ["done", "refused", "incomplete", "declined"] as const;
const key = normalizeProjectPathForComparison;

const make = Effect.gen(function* () {
  if (!(yield* HostProcess.isWindows)) {
    return WindowsDefender.of({
      read: Effect.fn("WindowsDefender.read")(() => Effect.succeed("unknown" as const)),
      folders: Effect.succeed(null),
      changeFolders: Effect.fn("WindowsDefender.changeFolders")(() =>
        Effect.succeed({ outcome: "failed" as const, alreadyLeftOut: [], folders: null }),
      ),
    });
  }
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* HostProcess.Environment;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = windowsPowerShellPath(environment);
  const systemEnvironment = Object.fromEntries(
    Object.entries(environment).filter(([name]) => /^(?:systemroot|windir|temp|tmp)$/i.test(name)),
  );
  const runPowerShell = Effect.fn("WindowsDefender.runPowerShell")(function* (
    script: string,
    variables: Readonly<Record<string, string>> = {},
  ) {
    const handle = yield* spawner.spawn(
      ChildProcess.make(
        command,
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-EncodedCommand",
          Buffer.from(script, "utf16le").toString("base64"),
        ],
        {
          cwd: command.slice(0, command.lastIndexOf("\\")),
          env: { ...systemEnvironment, ...variables },
          extendEnv: false,
          forceKillAfter: "1 second",
          stdin: "ignore",
          windowsHide: true,
        },
      ),
    );
    const [output, code] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.drainFork(handle.stderr), Stream.decodeText, Stream.mkString),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    return { output, code: Number(code) };
  }, Effect.scoped);
  const probe = runPowerShell(STATUS_SCRIPT).pipe(
    Effect.map(({ output, code }) => (code === 0 ? parseDefenderStatus(output) : unknownStatus)),
    Effect.timeout("5 seconds"),
    Effect.orElseSucceed(() => unknownStatus),
  );
  const cached = yield* Effect.cachedWithTTL(probe, "10 seconds");
  const read = Effect.fn("WindowsDefender.read")(function* (includeDetails: boolean) {
    const { status, detail } = yield* cached;
    return includeDetails ? (detail ?? status) : status;
  });

  const locations = {
    system: [
      ...["SystemRoot", "windir", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"].flatMap(
        (name) => environment[name] || [],
      ),
      // What people and pages bring in. The database lies beside it, so it cannot be offered.
      config.attachmentsDir,
      config.browserArtifactsDir,
      config.providerStatusCacheDir,
    ],
    personal: [home],
  };
  /** The folder itself, without links: Defender does not follow one inside an exclusion. */
  const realFolder = Effect.fnUntraced(
    function* (folder: string) {
      const real = yield* fileSystem.realPath(folder);
      return (yield* fileSystem.stat(real)).type === "Directory" ? real : null;
    },
    Effect.orElseSucceed(() => null),
  );
  const readChoices = Effect.fn("WindowsDefender.readChoices")(function* () {
    const projects = yield* projectStore.listShells();
    const candidates = [
      ...projects.map(({ title, workspaceRoot }) => ({
        kind: "project" as const,
        title,
        folder: workspaceRoot,
      })),
      ...managedWorktreesDirectories(
        yield* settings.getSettings,
        config.worktreesDir,
        path,
        home,
      ).map((folder) => ({ kind: "worktrees" as const, title: null, folder })),
      { kind: "logs" as const, title: null, folder: config.logsDir },
    ];
    const choices = new Map<string, DefenderFolders["choices"][number]>();
    for (const { kind, title, folder } of candidates) {
      const real = yield* realFolder(folder);
      if (real === null || choices.has(key(real))) continue;
      const problem = Folders.defenderFolderProblem(real, locations);
      choices.set(key(real), { path: real, kind, title, problem });
    }
    return choices;
  });
  const readRecord = runPowerShell(Folders.RECORD_SCRIPT).pipe(
    Effect.map(({ output, code }) => (code === 0 ? Folders.parseRecord(output) : null)),
    Effect.timeout("10 seconds"),
    Effect.orElseSucceed(() => null),
    Effect.withSpan("WindowsDefender.readRecord"),
  );
  const folders = Effect.gen(function* () {
    const leftOut = yield* readRecord;
    if (leftOut === null) return null;
    const own = new Set(leftOut.map((folder) => key(folder.path)));
    const choices = [...(yield* readChoices()).values()];
    return { leftOut, choices: choices.filter((choice) => !own.has(key(choice.path))) };
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not read the folders for Microsoft Defender", error).pipe(
        Effect.as(null),
      ),
    ),
    Effect.withSpan("WindowsDefender.folders"),
  );

  /** The folders to send to the elevated script, or why none are sent. */
  const planChange = Effect.fnUntraced(function* ({ change, paths }: DefenderFoldersChange) {
    const record = yield* readRecord;
    if (record === null) return "failed" as const;
    const wanted = new Set(paths.map(key));
    if (change === "scanAgain") {
      const own = record.flatMap((folder) => (wanted.has(key(folder.path)) ? [folder.path] : []));
      return own.length === wanted.size ? own : ("refused" as const);
    }
    if ((yield* read(true)) !== "active") return "refused" as const;
    const choices = yield* readChoices();
    const picked = [...wanted].flatMap((folder) => {
      const choice = choices.get(folder);
      return choice?.problem === null ? [choice.path] : [];
    });
    if (picked.length !== wanted.size) return "refused" as const;
    // One prompt must be enough to take everything back.
    const all = [...record.map((folder) => folder.path), ...picked];
    return Folders.foldersFit(all) ? picked : ("tooMany" as const);
  });
  const lock = yield* Semaphore.make(1);
  const changeFolders = Effect.fn("WindowsDefender.changeFolders")(function* (
    input: DefenderFoldersChange,
  ) {
    const plan = yield* planChange(input).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not prepare the change for Microsoft Defender", error).pipe(
          Effect.as("failed" as const),
        ),
      ),
    );
    if (typeof plan === "string") {
      return { outcome: plan, alreadyLeftOut: [], folders: yield* folders };
    }
    const mode = input.change === "leaveOut" ? "add" : "remove";
    const code = yield* runPowerShell(Folders.ELEVATE_SCRIPT, {
      [Folders.ARGUMENTS_VARIABLE]: Folders.changeArguments(mode, plan),
    }).pipe(
      Effect.map((result) => result.code),
      // Windows closes an unanswered prompt by itself after about two minutes.
      Effect.timeout("5 minutes"),
      Effect.catch((error) =>
        Effect.logWarning("Microsoft Defender was not changed", error).pipe(Effect.as(1)),
      ),
    );
    const outcome =
      OUTCOMES.find((candidate) => Folders.CHANGE_EXIT[candidate] === code) ?? ("failed" as const);
    const after = yield* folders;
    const own = new Set(after?.leftOut.map((folder) => key(folder.path)));
    return {
      outcome,
      alreadyLeftOut:
        mode === "add" && outcome === "done" && after !== null
          ? plan.filter((folder) => !own.has(key(folder)))
          : [],
      folders: after,
    };
  }, lock.withPermits(1));
  return WindowsDefender.of({ read, folders, changeFolders });
});

export const layer = Layer.effect(WindowsDefender, make);
