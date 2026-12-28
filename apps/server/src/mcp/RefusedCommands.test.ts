import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { NodeHttpServer } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
} from "@concordia/contracts";
import * as McpProviderSessions from "@concordia/provider-core/server/McpProviderSessions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { McpSchema } from "effect/ai";
import { HttpBody, HttpClient, HttpRouter } from "effect/http";

import {
  makeProviderThread,
  makeRun,
  makeThread,
  providerThreadUpdatedEvent,
  runEvent,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as McpClientInput from "./McpClientInput.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";
import * as McpSessionRegistryTestkit from "./McpSessionRegistry.testkit.ts";
import * as RefusedCommands from "./RefusedCommands.ts";

const TOKEN = "hook-token";
const environmentId = EnvironmentId.make("env-local");
const claude = ProviderInstanceId.make("claude");
const folder = "/home/user/app";
const command = "rm -r dist";
const thread = (name: string) => ({
  threadId: ThreadId.make(name),
  providerSessionId: `mcp-${name}`,
  providerInstanceId: claude,
});
const chat = thread("chat");
const providerThreadOf = (threadId: string) => ProviderThreadId.make(`provider-${threadId}`);
const runOf = (threadId: string) => RunId.make(`run-${threadId}`);

const setTurn = Effect.fnUntraced(function* (threadId: ThreadId, status: "running" | "completed") {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const now = yield* DateTime.now;
  yield* store.apply(
    runEvent(
      `run-${threadId}-${status}`,
      status === "running" ? "run.created" : "run.updated",
      makeRun(threadId, runOf(threadId), now, {
        status,
        providerThreadId: providerThreadOf(threadId),
      }),
    ),
  );
});

/** A thread at work. Its agent's own session, which hooks name, is `session-<thread>`. */
const start = Effect.fnUntraced(function* ({ threadId }: ReturnType<typeof thread>) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const now = yield* DateTime.now;
  yield* store.apply(threadCreatedEvent(`thread-${threadId}`, makeThread(threadId, now)));
  yield* store.apply(
    providerThreadUpdatedEvent(
      `provider-thread-${threadId}`,
      makeProviderThread(threadId, providerThreadOf(threadId), now, {
        nativeThreadRef: {
          driver: ProviderDriverKind.make("claudeAgent"),
          nativeId: `session-${threadId}`,
          strength: "strong",
        },
      }),
    ),
  );
  yield* setTurn(threadId, "running");
});

const layer = HttpRouter.serve(RefusedCommands.routeLayer, {
  disableListenLog: true,
  disableLogger: true,
}).pipe(
  Layer.provideMerge(RefusedCommands.layer),
  Layer.provideMerge(ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory))),
  Layer.provideMerge(McpProviderSessions.layer),
  Layer.provideMerge(
    Layer.effect(
      McpSessionRegistry.McpSessionRegistry,
      Effect.map(McpSessionRegistry.McpSessionRegistry, (registry) => ({
        ...registry,
        isHookToken: (token: string) => token === TOKEN,
      })),
    ).pipe(Layer.provide(McpSessionRegistryTestkit.layer)),
  ),
  Layer.provideMerge(NodeCrypto.layer),
  Layer.provideMerge(NodeHttpServer.layerTest),
);

/** What a hook does: it posts its own input and reads whether it may let the command through. */
const hook = (
  refused: { command?: string; cwd?: string; session?: string; tool?: string } = {},
  token = TOKEN,
) =>
  HttpClient.post(`${McpSessionRegistry.REFUSED_COMMAND_ROUTE}/${token}`, {
    body: HttpBody.jsonUnsafe({
      session_id: refused.session ?? "session-chat",
      cwd: refused.cwd ?? folder,
      hook_event_name: "PreToolUse",
      tool_name: refused.tool ?? "Bash",
      tool_input: { command: refused.command ?? command, description: "Clean up" },
    }),
  }).pipe(Effect.map((response) => response.status));

/** An agent asks; the person answers in the app, and the client replies `reply`. */
const ask = Effect.fnUntraced(function* (
  approved: boolean | undefined,
  reply: "accept" | "decline" = approved === false ? "decline" : "accept",
  caller = chat,
) {
  const sessions = yield* McpProviderSessions.McpProviderSessions;
  const refusedCommands = yield* RefusedCommands.RefusedCommands;
  yield* sessions.showsApprovalRequests(claude);
  yield* sessions.reportsHookFolders(claude, true);
  yield* sessions.set({
    ...caller,
    environmentId,
    endpoint: "http://127.0.0.1/mcp",
    authorizationHeader: "Bearer made-up",
    browserToolsAvailable: false,
  });
  const capabilities = new McpSchema.ClientCapabilities({ elicitation: {} });
  return yield* refusedCommands
    .ask(caller, runOf(caller.threadId), { command, folder, reason: "It is stale." })
    .pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId,
        requestNamespace: caller.providerSessionId,
        thread: caller,
        client: undefined,
        capabilities: new Set<McpInvocationContext.McpCapability>(),
        issuedAt: 0,
      }),
      Effect.provideService(McpClientInput.McpClientInput, {
        request: Ref.makeUnsafe<McpSchema.InputRequired | undefined>(undefined),
        sessions,
      }),
      Effect.provideService(
        McpSchema.McpRequestContext,
        McpSchema.McpRequestContext.of({
          clientId: 1,
          protocolVersion: "2025-06-18",
          clientCapabilities: capabilities,
        }),
      ),
      Effect.provideService(
        McpSchema.McpServerClient,
        McpSchema.McpServerClient.of({
          clientId: 1,
          protocolVersion: "2025-06-18",
          clientCapabilities: capabilities,
          clientInfo: { name: "test", version: "1" },
          initializePayload: {
            protocolVersion: "2025-06-18",
            capabilities: { elicitation: {} },
            clientInfo: { name: "test", version: "1" },
          },
          getClient: Effect.succeed({
            listRoots: () => Effect.die("unused"),
            createMessage: () => Effect.die("unused"),
            elicit: ({ message }) =>
              (approved === undefined
                ? Effect.void
                : sessions.answerApprovalRequests(caller.threadId, message, approved)
              ).pipe(Effect.as({ action: reply, content: {} } as never)),
          }),
        }),
      ),
    );
});

describe("RefusedCommands", () => {
  it.effect("an accepted command passes one hook, and no other command, folder or chat", () =>
    Effect.gen(function* () {
      yield* start(chat);
      expect(yield* hook()).toBe(403);
      expect(yield* ask(true)).toBe("accepted");
      expect(yield* hook({ command: `${command} ` })).toBe(403);
      expect(yield* hook({ cwd: `${folder}/` })).toBe(403);
      expect(yield* hook({ session: "session-other" })).toBe(403);
      expect(yield* hook({ tool: "apply_patch" })).toBe(400);
      expect(yield* hook({}, "guessed")).toBe(404);
      expect(yield* hook()).toBe(200);
      expect(yield* hook()).toBe(403);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("of hooks that ask at the same time, one gets the acceptance", () =>
    Effect.gen(function* () {
      yield* start(chat);
      yield* ask(true);
      const answers = yield* Effect.all(
        Array.from({ length: 8 }, () => hook()),
        {
          concurrency: "unbounded",
        },
      );
      expect(answers.filter((status) => status === 200)).toHaveLength(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an unused acceptance ends with its turn, and with its session", () =>
    Effect.gen(function* () {
      const turn = thread("ended-turn");
      yield* start(turn);
      yield* ask(true, "accept", turn);
      yield* setTurn(turn.threadId, "completed");
      expect(yield* hook({ session: "session-ended-turn" })).toBe(403);

      const session = thread("ended-session");
      yield* start(session);
      yield* ask(true, "accept", session);
      yield* (yield* McpProviderSessions.McpProviderSessions).clear(session.threadId);
      expect(yield* hook({ session: "session-ended-session" })).toBe(403);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("only the person's own Accept counts", () =>
    Effect.gen(function* () {
      yield* start(chat);
      expect(yield* ask(false)).toBe("declined");
      // An agent that reaches the tool with a client of its own can answer for itself.
      expect(yield* ask(undefined, "accept")).toBe("unconfirmed");
      expect(yield* hook()).toBe(403);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not ask where hooks report another folder than the command's", () =>
    Effect.gen(function* () {
      const refusedCommands = yield* RefusedCommands.RefusedCommands;
      const error = yield* refusedCommands
        .ask(chat, runOf(chat.threadId), { command, folder, reason: "It is stale." })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ reason: "provider" });
    }).pipe(Effect.provide(layer)),
  );
});
