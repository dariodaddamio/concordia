import {
  ProviderApprovalRefusedCommand,
  type ProviderInstanceId,
  type RunId,
  type ThreadId,
} from "@concordia/contracts";
import * as McpProviderSessions from "@concordia/provider-core/server/McpProviderSessions";
import { stableStringify } from "@concordia/shared/stableStringify";
import * as ByteSize from "effect/ByteSize";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { isActiveRun } from "../orchestration-v2/ThreadManagementService.ts";
import * as McpClientInput from "./McpClientInput.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";

export class RefusedCommandNotAskableError extends Schema.TaggedError<RefusedCommandNotAskableError>()(
  "RefusedCommandNotAskableError",
  { reason: Schema.Literals(["provider", "turn", "client"]) },
) {
  override get message(): string {
    switch (this.reason) {
      case "provider":
        return "This agent's hooks cannot receive the person's answer. It works with Claude, and with Codex 0.166 or newer.";
      case "turn":
        return "Only a running turn can ask for a refused command.";
      case "client":
        return "This client cannot ask the person.";
    }
  }
}

class HookInputNotTextError extends Schema.TaggedError<HookInputNotTextError>()(
  "HookInputNotTextError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The hook's input is not UTF-8.";
  }
}

/** The turn an acceptance belongs to, and the agent session whose hooks may ask for it. */
interface Turn {
  readonly runId: RunId;
  readonly attemptId: string | null;
  readonly nativeSessionId: string;
}

interface Acceptance extends Turn {
  readonly threadId: ThreadId;
  readonly mcpSessionId: string;
  readonly command: string;
  readonly folder: string;
}

export class RefusedCommands extends Context.Service<
  RefusedCommands,
  {
    /** Asks the person for one run. Accepting leaves an acceptance that one hook can take. */
    readonly ask: (
      thread: {
        readonly threadId: ThreadId;
        readonly providerSessionId: string;
        readonly providerInstanceId: ProviderInstanceId;
      },
      activeRunId: RunId | null,
      request: Pick<ProviderApprovalRefusedCommand, "command" | "folder" | "reason">,
    ) => Effect.Effect<
      Exclude<McpClientInput.Approval, "unavailable">,
      RefusedCommandNotAskableError
    >;
    /** Uses up the acceptance of exactly this command, in this folder and agent session. */
    readonly take: (refused: {
      readonly nativeSessionId: string;
      readonly folder: string;
      readonly command: string;
    }) => Effect.Effect<boolean>;
  }
>()("concordia/mcp/RefusedCommands") {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sessions = yield* McpProviderSessions.McpProviderSessions;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const acceptances = yield* Ref.make<ReadonlyArray<Acceptance>>([]);

  const activeTurn = Effect.fn("RefusedCommands.activeTurn")(function* (
    threadId: ThreadId,
    runId: RunId,
  ) {
    const { runs, providerThreads } = yield* projections.getThreadRecords(
      threadId,
      ["runs", "providerThreads"],
      { runIds: [runId] },
    );
    const run = runs.find((candidate) => candidate.id === runId);
    const nativeSessionId = providerThreads.find(
      (candidate) => candidate.id === run?.providerThreadId,
    )?.nativeThreadRef?.nativeId;
    return run === undefined || !isActiveRun(run) || nativeSessionId == null
      ? undefined
      : { runId, attemptId: run.activeAttemptId, nativeSessionId };
  });

  const ask: RefusedCommands["Service"]["ask"] = Effect.fn("RefusedCommands.ask")(
    function* (thread, activeRunId, request) {
      if (!(yield* sessions.areHookFoldersReported(thread.providerInstanceId))) {
        return yield* new RefusedCommandNotAskableError({ reason: "provider" });
      }
      const turn: Turn | undefined =
        activeRunId === null
          ? undefined
          : yield* activeTurn(thread.threadId, activeRunId).pipe(
              Effect.orElseSucceed(() => undefined),
            );
      if (turn === undefined) return yield* new RefusedCommandNotAskableError({ reason: "turn" });
      const { command, folder, reason } = request;
      // The answer counts for this text and this turn, so a kept one is worth nothing later.
      const state = yield* digest
        .digestHex(
          Digest.sha256,
          new TextEncoder().encode(
            stableStringify([command, folder, reason, turn.runId, turn.attemptId]),
          ),
        )
        .pipe(Effect.orDie);
      // A person's answer reaches every open request with its message. Without an id of its own, a
      // second request for the same command, which nobody was shown, would be accepted with it.
      const id = yield* random.uuidV4().pipe(Effect.orDie);
      const answer = yield* McpClientInput.askApproval({
        key: "refused-command",
        state,
        message: `Run a refused command once?\n\n${command}\n\nFolder: ${folder}\nReason: ${reason}\nRequest: ${id}`,
        refusedCommand: { command, folder, reason },
      });
      if (answer === "unavailable") {
        return yield* new RefusedCommandNotAskableError({ reason: "client" });
      }
      if (answer === "accepted") {
        yield* Ref.update(acceptances, (current) => [
          ...current.filter(
            (kept) =>
              kept.threadId !== thread.threadId ||
              (kept.runId === turn.runId && kept.attemptId === turn.attemptId),
          ),
          {
            ...turn,
            threadId: thread.threadId,
            mcpSessionId: thread.providerSessionId,
            command,
            folder,
          },
        ]);
      }
      return answer;
    },
  );

  const take: RefusedCommands["Service"]["take"] = Effect.fn("RefusedCommands.take")(
    function* (refused) {
      // Removed before anything else is read, so of two hooks asking at once only one finds it.
      const taken = yield* Ref.modify(acceptances, (current) => {
        const index = current.findIndex(
          (kept) =>
            kept.nativeSessionId === refused.nativeSessionId &&
            kept.folder === refused.folder &&
            kept.command === refused.command,
        );
        return index === -1 ? [undefined, current] : [current[index], current.toSpliced(index, 1)];
      });
      if (taken === undefined) return false;
      const session = yield* sessions.read(taken.threadId);
      if (session?.providerSessionId !== taken.mcpSessionId) return false;
      const turn = yield* activeTurn(taken.threadId, taken.runId).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      return turn?.attemptId === taken.attemptId && turn.nativeSessionId === taken.nativeSessionId;
    },
  );

  return RefusedCommands.of({ ask, take });
});

export const layer = Layer.effect(RefusedCommands, make);

/** What Claude Code and Codex write to a hook's standard input, which the hook passes on as is. */
const HookInput = Schema.fromJsonString(
  Schema.Struct({
    session_id: Schema.String,
    cwd: Schema.String,
    // Another tool can carry the same text as `command` and do something else with it.
    tool_name: Schema.Literal("Bash"),
    tool_input: Schema.Struct({ command: Schema.String }),
  }),
);
const decodeHookInput = Schema.decodeUnknownEffect(HookInput);

const MAX_BODY_BYTES = 1024 * 1024;

const makeHandler = Effect.gen(function* () {
  const refusedCommands = yield* RefusedCommands;
  const registry = yield* McpSessionRegistry.McpSessionRegistry;
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { token } = yield* HttpRouter.params;
    if (token === undefined || !registry.isHookToken(token)) {
      return HttpServerResponse.empty({ status: 404 });
    }
    const input = yield* request.arrayBuffer.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
      // Bytes that are not UTF-8 must not turn into the text that was accepted.
      Effect.flatMap((body) =>
        Effect.try({
          try: () => new TextDecoder("utf-8", { fatal: true }).decode(body),
          catch: (cause) => new HookInputNotTextError({ cause }),
        }),
      ),
      Effect.flatMap(decodeHookInput),
      Effect.option,
    );
    if (Option.isNone(input)) {
      return HttpServerResponse.text(
        "Send the input of a Claude or Codex hook for a Bash command, unchanged.\n",
        { status: 400 },
      );
    }
    const { session_id: nativeSessionId, cwd: folder, tool_input } = input.value;
    const accepted = yield* refusedCommands.take({
      nativeSessionId,
      folder,
      command: tool_input.command,
    });
    return accepted
      ? HttpServerResponse.text("accepted\n")
      : HttpServerResponse.text(
          `The user has not accepted it. If the work needs exactly this command, ask with Concordia's request_refused_command, folder ${folder}\n`,
          { status: 403 },
        );
  });
});

export const routeLayer = Layer.unwrap(
  Effect.map(makeHandler, (handler) =>
    HttpRouter.add("POST", `${McpSessionRegistry.REFUSED_COMMAND_ROUTE}/:token`, handler, {
      redactedParams: ["token"],
    }),
  ),
);
