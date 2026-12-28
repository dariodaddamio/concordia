import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  isProtectedByMode,
  isProtectedDescriptor,
  isProtectedProgram,
} from "./ProgramProtection.ts";

const INSTALLER = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
const ME = "S-1-5-21-1004336348-1177238915-682003330-1001";
// As Windows 11 writes them.
const PROGRAM_FILES = `O:${INSTALLER}D:PAI(A;;FA;;;${INSTALLER})(A;CIIO;GA;;;${INSTALLER})(A;;0x1301bf;;;SY)(A;OICIIO;GA;;;SY)(A;;0x1301bf;;;BA)(A;OICIIO;GA;;;BA)(A;;0x1200a9;;;BU)(A;OICIIO;GXGR;;;BU)(A;OICIIO;GA;;;CO)(A;;0x1200a9;;;AC)`;
const INSTALLED = `O:BAG:SYD:AI(A;ID;FA;;;${INSTALLER})(A;ID;FA;;;SY)(A;ID;FA;;;BA)(A;ID;0x1200a9;;;BU)(A;ID;0x1200a9;;;S-1-15-2-2)`;
const DRIVE = `O:${INSTALLER}D:PAI(A;;LC;;;AU)(A;OICIIO;SDGXGWGR;;;AU)(A;;FA;;;SY)(A;OICIIO;GA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)`;

it("trusts what only administrators of Windows can change", () => {
  for (const descriptor of [PROGRAM_FILES, INSTALLED]) {
    assert.isTrue(isProtectedDescriptor(descriptor, false), descriptor);
  }
  assert.isTrue(isProtectedDescriptor(DRIVE, true));
  // Creating a folder is harmless at the top of a drive only.
  assert.isFalse(isProtectedDescriptor(DRIVE, false));
  for (const [name, descriptor] of [
    ["a scoop or winget folder of the user", `O:${ME}D:AI(A;ID;FA;;;SY)(A;ID;FA;;;${ME})`],
    ["owned by the user, who can change the list", `O:${ME}D:AI(A;ID;0x1200a9;;;${ME})`],
    ["a tools folder at the top of a drive", "O:BAD:AI(A;ID;FA;;;BA)(A;ID;0x1301bf;;;AU)"],
    ["ProgramData", "O:SYD:PAI(A;OICI;FA;;;SY)(A;CI;DCLCRPCR;;;BU)(A;OICI;0x1200a9;;;BU)"],
    ["a right to delete", "O:BAD:(A;;SD;;;BU)"],
    ["a right to change the list", "O:BAD:(A;;0x40000;;;BU)"],
    ["a generic right to write", "O:BAD:(A;;GW;;;WD)"],
    ["a denied right does not weigh against it", "O:BAD:(D;;FA;;;BU)(A;;FA;;;AU)"],
    ["no list at all", "O:BAD:NO_ACCESS_CONTROL"],
    ["a condition", 'O:BAD:(XA;;FA;;;WD;(@User.a == "b"))'],
    ["an unknown right", "O:BAD:(A;;ZZ;;;BU)"],
    ["nothing", ""],
  ] as const) {
    assert.isFalse(isProtectedDescriptor(descriptor, true), name);
  }
});

it.effect("asks Windows about the program, its folders and every library beside it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const program = path.join(base, "bin", "rg.exe");
    yield* fs.makeDirectory(path.dirname(program));
    yield* fs.writeFileString(program, "");
    yield* fs.writeFileString(path.join(base, "bin", "beside.dll"), "");
    // Stands in for PowerShell, with one line for each place that it is asked about.
    const powerShell = `${base}/Windows\\System32\\WindowsPowerShell\\v1.0`;
    yield* fs.makeDirectory(powerShell);
    const answers = Effect.fnUntraced(function* (administrator: string, weak: string) {
      const shell = `${powerShell}\\powershell.exe`;
      yield* fs.writeFileString(
        shell,
        `#!/bin/sh
export PATH=/usr/bin:/bin
echo ${administrator}
printf '%s' "$CONCORDIA_PLACES" | base64 -d | tr '\\0' '\\n' | while read -r place || [ -n "$place" ]; do
  case "$place" in
    ${weak}) echo 'O:BAD:AI(A;ID;0x1301bf;;;AU)' ;;
    *) echo '${INSTALLED}' ;;
  esac
done
`,
      );
      yield* fs.chmod(shell, 0o755);
      return yield* isProtectedProgram({
        program,
        platform: "win32",
        environment: { SystemRoot: `${base}/Windows` },
      });
    });
    assert.isTrue(yield* answers("False", "nothing"));
    assert.isFalse(yield* answers("True", "nothing"));
    for (const weak of ["*/rg.exe", "*/beside.dll", "*/bin", path.dirname(base), "/"]) {
      assert.isFalse(yield* answers("False", weak), weak);
    }
    yield* fs.remove(powerShell, { recursive: true });
    assert.isFalse(
      yield* isProtectedProgram({
        program,
        platform: "win32",
        environment: { SystemRoot: `${base}/Windows` },
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "trusts on Linux only what root installed, and nothing when it runs as root itself",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const git = yield* fs.realPath("/usr/bin/git");
      const mine = path.join(yield* fs.makeTempDirectoryScoped(), "git");
      yield* fs.copyFile(git, mine);
      const answers = yield* Effect.promise(() =>
        Promise.all([
          isProtectedByMode(git, 1000),
          isProtectedByMode(git, 0),
          // In a folder everybody can write to, whoever owns the file.
          isProtectedByMode(mine, 1000),
        ]),
      );
      assert.deepEqual(answers, [true, false, false]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
