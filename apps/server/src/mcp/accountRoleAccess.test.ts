import { expect, it } from "@effect/vitest";
import {
  type AccountRole,
  EnvironmentId,
  MessageId,
  ProviderInstanceId,
  ThreadId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import {
  makeMessage,
  makeThread,
  messageUpdatedEvent,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import { assertHandsWorkOn } from "./accountRoleAccess.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";

const worker = ProviderInstanceId.make("worker");
const lead = ProviderInstanceId.make("lead");
const plain = ProviderInstanceId.make("plain");
const accountRoles: Record<string, AccountRole> = { [worker]: "worker", [lead]: "lead" };
const here = EnvironmentId.make("env-local");
const box = EnvironmentId.make("env-box");
const own = ThreadId.make("thread:own");
const parent = ThreadId.make("thread:parent");
const sender = ThreadId.make("thread:sender");
const stranger = ThreadId.make("thread:stranger");
const remoteSender = ThreadId.make("thread:remote-sender");

const callerOn = (instanceId: ProviderInstanceId): McpInvocationContext.McpInvocationScope => ({
  environmentId: here,
  requestNamespace: "account-roles",
  thread: { threadId: own, providerSessionId: "account-roles", providerInstanceId: instanceId },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
});

const layerSeed = Layer.effectDiscard(
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const sink = yield* EventSink.EventSinkV2;
    const from = (id: string, fields: Partial<Parameters<typeof makeMessage>[3]>) =>
      messageUpdatedEvent(
        `account-roles:${id}`,
        makeMessage(own, MessageId.make(`message:${id}`), now, { role: "user", ...fields }),
      );
    yield* sink.write({
      events: [
        threadCreatedEvent(
          "account-roles:own",
          makeThread(own, now, {
            lineage: {
              rootThreadId: parent,
              parentThreadId: parent,
              relationshipToParent: "subagent",
            },
          }),
        ),
        from("local", { createdBy: "agent", senderThreadId: sender }),
        from("linked", {
          createdBy: "agent",
          linkedSender: { environmentId: box, threadId: remoteSender, title: "Captain" },
        }),
      ],
    });
  }),
);
const layerTest = Layer.mergeAll(
  McpHttpServer.layerOrchestratorToolkit,
  McpHttpServer.layerThreadToolkit,
  McpHttpServer.layerProjectRegistration,
  McpHttpServer.layerAttachmentToolkit,
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(Layer.mergeAll(AssetSigner.layer, DocumentText.layer)),
  Layer.provideMerge(layerSeed),
  Layer.provideMerge(
    McpToolkitSupport.makeMcpTestBaseLayer({
      name: "account-role-access",
      settings: { accountRoles },
    }),
  ),
);

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "account-roles", version: "1.0.0" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "account-roles", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

it.layer(layerTest)("account roles", (it) => {
  it.effect.each([
    ["delegate_task", { task: "Review it." }],
    ["delegate_task", { task: "Review it.", target: { environmentId: box } }],
    ["create_threads", { threads: [{ prompt: "Review it." }] }],
    ["thread_launch", { title: "Review", message: "Review it." }],
    ["thread_launch", { environmentId: box, title: "Review", message: "Review it." }],
    ["thread_send", { threadId: stranger, message: "Review it." }],
    [
      "thread_send_attachments",
      {
        threadId: stranger,
        message: "Look.",
        attachments: [
          { type: "file", id: "a-1", name: "a.txt", mimeType: "text/plain", sizeBytes: 1 },
        ],
      },
    ],
    [
      "message_queue",
      { threadId: stranger, action: "edit", queuedRunId: "run:1", text: "Review it." },
    ],
    ["run_scheduled_task_now", { taskId: "task:1" }],
  ] as const)("a Worker's chat cannot use %s for it: %o", ([name, args]) =>
    McpServer.McpServer.pipe(
      Effect.flatMap((server) => server.callTool({ name, arguments: args })),
      Effect.map((result) => {
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain("runs on a Worker account");
      }),
      Effect.provideService(McpInvocationContext.McpInvocationContext, callerOn(worker)),
      Effect.provideService(McpSchema.McpServerClient, client),
    ),
  );

  it.effect.each([
    { account: worker, target: undefined, allowed: false },
    { account: lead, target: undefined, allowed: true },
    { account: plain, target: undefined, allowed: true },
    { account: worker, target: { threadId: stranger }, allowed: false },
    { account: lead, target: { threadId: stranger }, allowed: true },
    // It reports back to whoever gave it the work, on either machine.
    { account: worker, target: { threadId: own }, allowed: true },
    { account: worker, target: { threadId: parent }, allowed: true },
    { account: worker, target: { threadId: sender, environmentId: here }, allowed: true },
    { account: worker, target: { threadId: remoteSender, environmentId: box }, allowed: true },
    // The same id on another machine is another chat.
    { account: worker, target: { threadId: sender, environmentId: box }, allowed: false },
    { account: worker, target: { threadId: remoteSender }, allowed: false },
  ])("$account may hand work to $target: $allowed", ({ account, target, allowed }) =>
    assertHandsWorkOn(target).pipe(
      Effect.match({ onFailure: ({ code }) => code, onSuccess: () => "allowed" }),
      Effect.map((outcome) => expect(outcome).toBe(allowed ? "allowed" : "capability_denied")),
      Effect.provideService(McpInvocationContext.McpInvocationContext, callerOn(account)),
    ),
  );
});
