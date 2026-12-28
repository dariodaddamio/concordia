// oxlint-disable effecttsgo/node-builtin-import -- needs lstat, which Effect's FileSystem does not have
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as HostProcess from "@concordia/shared/HostProcess";
import { windowsPowerShellPath } from "@concordia/shared/windowsSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/**
 * Tells whether only an administrator can change a program. A place says nothing about that: an
 * agent can often write to a folder on PATH, and an agent has the rights of this server at most.
 */

interface ProtectionInput {
  /** The real path of the program, without links. */
  readonly program: string;
  readonly platform: NodeJS.Platform;
  readonly environment: NodeJS.ProcessEnv;
}

/** The program and every folder on the way to it. */
function placesOf(program: string): string[] {
  const places = [program];
  for (let place = program; NodePath.dirname(place) !== place;) {
    place = NodePath.dirname(place);
    places.push(place);
  }
  return places;
}

/** On Linux and macOS each place must belong to root, and nobody else may write to it. */
export async function isProtectedByMode(program: string, userId: number): Promise<boolean> {
  if (userId === 0) return false;
  for (const place of placesOf(program)) {
    const info = await NodeFSP.lstat(place);
    // An access list that lets somebody write shows in the group's bits.
    if (info.isSymbolicLink() || info.uid !== 0 || (info.mode & 0o022) !== 0) return false;
  }
  return true;
}

// SYSTEM, Administrators, Windows' own installer, and the owner, who is one of these three.
const ADMINISTRATORS = new Set([
  "SY",
  "BA",
  "S-1-5-18",
  "S-1-5-32-544",
  "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464",
]);
const OWNER_RIGHTS = new Set(["OW", "S-1-3-4"]);
const RIGHTS: Partial<Record<string, number>> = {
  GA: 0x10000000,
  GX: 0x20000000,
  GW: 0x40000000,
  GR: 0x80000000,
  RC: 0x20000,
  SD: 0x10000,
  WD: 0x40000,
  WO: 0x80000,
  CC: 0x1,
  DC: 0x2,
  LC: 0x4,
  SW: 0x8,
  RP: 0x10,
  WP: 0x20,
  DT: 0x40,
  LO: 0x80,
  CR: 0x100,
  FA: 0x1f01ff,
  FR: 0x120089,
  FW: 0x120116,
  FX: 0x1200a0,
};
const READ_AND_EXECUTE = 0xa0000000 | 0x1200a9;
const CREATE_FOLDER = 0x4;
const DESCRIPTOR =
  /^O:(S-[\d-]+|[A-Z]{2})(?:G:(?:S-[\d-]+|[A-Z]{2}))?D:[A-Z]*((?:\([^()]*\))+)(?:S:.*)?$/;

/** Returns null for a right this does not know. */
function readRights(text: string): number | null {
  if (/^0x[0-9a-f]{1,8}$/i.test(text)) return Number(text);
  let rights = 0;
  for (const code of text.match(/..?/g) ?? []) {
    const right = RIGHTS[code];
    if (right === undefined) return null;
    rights |= right;
  }
  return rights;
}

/**
 * Reads a Windows security descriptor, and says no to everything it does not understand. Every
 * drive lets its users create folders at the top, which replaces nothing that is there.
 */
export function isProtectedDescriptor(descriptor: string, isDriveRoot: boolean): boolean {
  const [, owner = "", entries = ""] = DESCRIPTOR.exec(descriptor) ?? [];
  // An owner can always give rights to itself.
  if (!ADMINISTRATORS.has(owner)) return false;
  const harmless = READ_AND_EXECUTE | (isDriveRoot ? CREATE_FOLDER : 0);
  return Array.from(entries.matchAll(/\(([^()]*)\)/g), ([, entry = ""]) => entry.split(";")).every(
    ([type, flags = "", rights = "", , , holder = "", ...rest]) => {
      if (type === "D") return true;
      if (type !== "A" || rest.length > 0) return false;
      // Such an entry is only for what is created below, and each place below is read itself.
      if (/^(?:..)*IO/.test(flags)) return true;
      if (ADMINISTRATORS.has(holder) || OWNER_RIGHTS.has(holder)) return true;
      const allowed = readRights(rights);
      return allowed !== null && (allowed & ~harmless) === 0;
    },
  );
}

const PLACES = "CONCORDIA_PLACES";
// Only .NET calls: for a cmdlet PowerShell looks for modules in the documents of the user first,
// where an agent can put one.
const READ_DESCRIPTORS = `$ErrorActionPreference = 'Stop'
$user = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
[Console]::Out.WriteLine($user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))
$places = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:${PLACES}))
foreach ($place in $places.Split([char]0)) {
  if ([IO.Directory]::Exists($place)) { $access = [IO.Directory]::GetAccessControl($place) }
  else { $access = [IO.File]::GetAccessControl($place) }
  [Console]::Out.WriteLine($access.GetSecurityDescriptorSddlForm('Access, Owner'))
}`;

const isProtectedByAccessList = Effect.fnUntraced(function* (
  program: string,
  environment: NodeJS.ProcessEnv,
) {
  // Another computer decides who writes to a network folder.
  if (program.startsWith("\\\\")) return false;
  const folder = NodePath.dirname(program);
  // Windows loads libraries from the program's own folder before any other.
  const beside = yield* Effect.promise(() =>
    NodeFSP.readdir(folder, { withFileTypes: true }).catch(() => null),
  );
  if (beside === null || beside.length > 1_000 || beside.some((entry) => entry.isSymbolicLink()))
    return false;
  const places = placesOf(program);
  const all = [...places, ...beside.map(({ name }) => NodePath.join(folder, name))];
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const powerShell = windowsPowerShellPath(environment);
  const system = Object.fromEntries(
    Object.entries(environment).filter(([name]) => /^(?:systemroot|windir|temp|tmp)$/i.test(name)),
  );
  const printed = yield* spawner.string(
    ChildProcess.make(
      powerShell,
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(READ_DESCRIPTORS, "utf16le").toString("base64"),
      ],
      {
        // Not the folder of the program, which is still unknown: Windows also loads from here.
        cwd: NodePath.win32.dirname(powerShell),
        env: { ...system, [PLACES]: Buffer.from(all.join("\0")).toString("base64") },
        extendEnv: false,
        shell: false,
        stdin: "ignore",
        windowsHide: true,
      },
    ),
  );
  const [isAdministrator, ...descriptors] = printed.trim().split(/\r?\n/);
  return (
    isAdministrator === "False" &&
    descriptors.length === all.length &&
    descriptors.every((descriptor, index) =>
      isProtectedDescriptor(descriptor, index === places.length - 1),
    )
  );
});

export const isProtectedProgram = Effect.fn("ProgramProtection.isProtectedProgram")(
  function* ({ program, platform, environment }: ProtectionInput) {
    if (platform === "win32") return yield* isProtectedByAccessList(program, environment);
    const userId = yield* HostProcess.UserId;
    if (userId === undefined) return false;
    return yield* Effect.promise(() => isProtectedByMode(program, userId).catch(() => false));
  },
  Effect.orElseSucceed(() => false),
);

export const ProgramProtection = Context.Reference<typeof isProtectedProgram>(
  "concordia/workspace/ProgramProtection",
  { defaultValue: () => isProtectedProgram },
);
