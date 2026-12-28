import type { FoundAccountSignIn, ProviderInstanceConfig } from "@concordia/contracts";
import {
  mergeProviderInstanceEnvironment,
  withVendorCliInstallPath,
} from "@concordia/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@concordia/provider-core/server/pathExpansion";
import {
  isCommandMissingCause,
  spawnAndCollect,
} from "@concordia/provider-core/server/snapshotProbe";
import * as HostProcess from "@concordia/shared/HostProcess";
import { resolveSpawnCommand } from "@concordia/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as CodexErrors from "effect-codex-app-server/errors";

import { withCodexAppServerClient } from "./CodexProvider.ts";
import { makeClaudeEnvironment, mergeClaudeProcessEnvironment } from "./Drivers/ClaudeHome.ts";
import { configString, isolatedAccountEnvironment } from "./providerAccountFolder.ts";

const STATUS_TIMEOUT = "15 seconds";

const decodeClaudeStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ loggedIn: Schema.Boolean, email: Schema.optional(Schema.String) }),
  ),
);
const isCodexSpawnError = Schema.is(CodexErrors.CodexAppServerSpawnError);

const signedIn = (email: string | null | undefined): FoundAccountSignIn => {
  const trimmed = email?.trim();
  return { status: "signedIn", ...(trimmed ? { email: trimmed } : {}) };
};

/**
 * Asks the provider's own CLI who is signed in, with exactly what an account in that folder would
 * run with. Concordia opens no file of the folder, and the answer goes nowhere but to the caller.
 */
export const readAccountSignIn = Effect.fn("accountFolderSignIn.read")(
  function* (
    account: ProviderInstanceConfig,
    hostEnvironment: NodeJS.ProcessEnv,
    /** Neither CLI may start in a project, whose settings it would read. */
    cwd: string,
  ) {
    const isolated = yield* isolatedAccountEnvironment(account);
    const homePath = configString(account.config, "homePath");
    const binaryPath = expandHomePath(
      configString(account.config, "binaryPath") ||
        (account.driver === "claudeAgent" ? "claude" : "codex"),
      yield* HostProcess.HomeDirectory,
    );
    if (account.driver === "claudeAgent") {
      const env = yield* makeClaudeEnvironment(
        { homePath },
        yield* mergeClaudeProcessEnvironment(
          { homePath, enabled: false },
          isolated,
          hostEnvironment,
        ),
      );
      const command = yield* resolveSpawnCommand(binaryPath, ["auth", "status", "--json"], { env });
      const { stdout } = yield* spawnAndCollect(
        binaryPath,
        ChildProcess.make(command.command, command.args, {
          env,
          extendEnv: false,
          shell: command.shell,
          cwd,
        }),
        { maxStdoutBytes: 64 * 1024 },
      );
      const status = Option.getOrUndefined(decodeClaudeStatus(stdout));
      if (status === undefined) return { status: "failed" } as const;
      return status.loggedIn ? signedIn(status.email) : ({ status: "signedOut" } as const);
    }
    const { client } = yield* withCodexAppServerClient({
      binaryPath,
      homePath,
      cwd,
      environment: yield* withVendorCliInstallPath(
        yield* mergeProviderInstanceEnvironment(isolated, hostEnvironment),
      ),
    });
    const { account: login } = yield* client.request("account/read", { refreshToken: false });
    if (!login) return { status: "signedOut" } as const;
    return signedIn(login.type === "chatgpt" ? login.email : undefined);
  },
  Effect.scoped,
  Effect.timeout(STATUS_TIMEOUT),
  Effect.catch((error) =>
    Effect.succeed<FoundAccountSignIn>({
      status:
        isCommandMissingCause(error) ||
        (isCodexSpawnError(error) && isCommandMissingCause(error.cause))
          ? "cliMissing"
          : "failed",
    }),
  ),
);
