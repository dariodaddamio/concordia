import * as HostProcess from "@concordia/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- One hash of a short text, read once at start.
import * as NodeCrypto from "node:crypto";

import * as ProcessRunner from "../processRunner.ts";

const readFile = (path: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readFileString(path)),
    Effect.map((text) => text.trim()),
    Effect.orElseSucceed(() => ""),
  );

const readCommand = (command: string, args: ReadonlyArray<string>) =>
  ProcessRunner.ProcessRunner.pipe(
    Effect.flatMap((runner) =>
      runner.run({ command, args, timeout: "5 seconds", timeoutBehavior: "timedOutResult" }),
    ),
    Effect.map((result) => (result.code === 0 ? result.stdout.trim() : "")),
    Effect.orElseSucceed(() => ""),
  );

/**
 * Tells whether two running servers share a computer: equal only there, null where the system does
 * not say. Linux and macOS give an id of this start, which a copied disk does not share; Windows
 * has only its installation's, so the host's name counts too. Hashed, because it goes to peers.
 */
export const readComputerId = Effect.fn("readComputerId")(function* () {
  const platform = yield* HostProcess.Platform;
  const system =
    platform === "linux"
      ? yield* readFile("/proc/sys/kernel/random/boot_id")
      : platform === "darwin"
        ? yield* readCommand("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"])
        : platform === "win32"
          ? ((yield* readCommand("reg.exe", [
              "query",
              "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
              "/v",
              "MachineGuid",
              "/reg:64",
            ])).match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1] ?? "")
          : "";
  if (system === "") return null;
  const hostname = yield* HostProcess.Hostname;
  return NodeCrypto.hash("sha256", `concordia-computer\n${system}\n${hostname}`, "hex");
});
