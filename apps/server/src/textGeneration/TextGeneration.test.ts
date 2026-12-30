import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  DEFAULT_TEXT_GENERATION_MODEL,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ServerProvider,
} from "@concordia/contracts";
import type { ProviderInstance } from "@concordia/provider-core/server/driver";
import type { ManagedServerProvider } from "@concordia/provider-core/server/snapshot";
import * as TextGenerationOperations from "@concordia/provider-core/server/textGenerationOperations";
import * as Quiescence from "@concordia/shared/Quiescence";
import * as TestSourceControlHost from "@concordia/source-control-testing/TestSourceControlHost";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { expect } from "vite-plus/test";

import * as Calls from "../../testkit/story/Calls.ts";
import * as StubAdapter from "../../testkit/story/StubAdapter.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TextGeneration from "./TextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";

const makeStaticSnapshot = (snapshot: ServerProvider): ManagedServerProvider => ({
  resolveMaintenance: () =>
    Effect.succeed({ provider: snapshot.driver, packageName: null, update: null }),
  getSnapshot: Effect.succeed(snapshot),
  refresh: Effect.succeed(snapshot),
  streamChanges: Stream.empty,
  applyUsageLimits: () => Effect.void,
});

const makeTestOrchestrationAdapter = (instanceId: ProviderInstanceId, driver: ProviderDriverKind) =>
  StubAdapter.make({
    key: instanceId,
    config: { driver },
    calls: Calls.make(Quiescence.makeController().tracker, () => {}),
    turns: new Map(),
  });

const makeRecordingTextGeneration = (
  calls: ModelSelection[],
  replyJson: string,
  options: { readonly investigatesCheckout?: boolean } = {},
) => {
  const runner: TextGenerationOperations.Runner = (request) =>
    Effect.sync(() => {
      calls.push(request.modelSelection);
    }).pipe(Effect.andThen(TextGenerationOperations.decodeJsonReply(request, "Test", replyJson)));
  return TextGenerationOperations.fromRunner(
    "Test",
    options.investigatesCheckout === false
      ? TextGenerationOperations.withoutInvestigation("Test", runner)
      : runner,
  );
};

const layerProviderInstanceRegistry = (instances: ReadonlyArray<ProviderInstance>) =>
  Layer.effect(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
    Effect.map(ProviderInstanceRegistry.ProviderInstanceRegistry, (empty) =>
      ProviderInstanceRegistry.ProviderInstanceRegistry.of({
        ...empty,
        listInstances: Effect.succeed(instances),
        getInstance: (id) =>
          Effect.succeed(instances.find((instance) => instance.instanceId === id)),
      }),
    ),
  ).pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty));

const layerEmptySourceControlRegistry = Layer.effect(
  SourceControlProviderRegistry.SourceControlProviderRegistry,
  SourceControlProviderRegistry.makeWithProviders([]),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer)),
      TestSourceControlHost.layer(),
      ServerConfig.layerTest(process.cwd(), { prefix: "concordia-text-generation-test-" }),
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const id = (value: string) => ProviderInstanceId.make(value);

const catalogModel = (slug: string, isCustom = false): ServerProvider["models"][number] => ({
  slug,
  name: slug,
  isCustom,
  capabilities: {
    optionDescriptors: [
      {
        id: "variant",
        label: "Reasoning",
        type: "select",
        options: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
        ],
      },
    ],
  },
});

const providerSnapshot = (
  driver: string,
  overrides: Partial<ServerProvider> = {},
): ServerProvider => ({
  instanceId: id(driver),
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  version: null,
  checkedAt: "1970-01-01T00:00:00Z",
  models: [],
  slashCommands: [],
  skills: [],
  ...overrides,
});

const atLimit = {
  usageLimits: {
    checkedAt: "1970-01-01T00:00:00Z",
    windows: [{ id: "session", kind: "session" as const, label: "Session", usedPercent: 100 }],
  },
};
const HAIKU = "claude-haiku-5-5";
const localModel = catalogModel("ollama/qwen3");
const bigPickle = catalogModel("opencode/big-pickle");
const zenModel = catalogModel("opencode/claude-opus");
const openCode = (overrides?: Partial<ServerProvider>) =>
  providerSnapshot("opencode", { models: [localModel, bigPickle, zenModel], ...overrides });
const codex = (overrides?: Partial<ServerProvider>) => providerSnapshot("codex", overrides);
const claude = (overrides?: Partial<ServerProvider>) => providerSnapshot("claudeAgent", overrides);
const chatOn = (instance: string, model: string): ModelSelection => ({
  instanceId: id(instance),
  model,
  options: [{ id: "variant", value: "high" }],
});
const low = [{ id: "variant", value: "low" }];

type RoutingCase = {
  readonly name: string;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly chat?: ModelSelection;
  readonly chosen?: ModelSelection;
  readonly defaultModel?: ModelSelection;
  readonly offForProject?: string;
  /** Null: nothing is sent to any account. */
  readonly writer: ModelSelection | null;
};

const ROUTING_CASES: ReadonlyArray<RoutingCase> = [
  {
    name: "OpenCode only, chat on a local model",
    providers: [openCode()],
    chat: chatOn("opencode", "ollama/qwen3"),
    writer: { instanceId: id("opencode"), model: "ollama/qwen3", options: low },
  },
  {
    name: "OpenCode only, chat on OpenCode's hosted models",
    providers: [openCode()],
    chat: chatOn("opencode", "opencode/claude-opus"),
    writer: { instanceId: id("opencode"), model: "opencode/big-pickle", options: low },
  },
  {
    name: "OpenCode with its own small_model",
    providers: [openCode({ smallModel: "ollama/tiny" })],
    chat: chatOn("opencode", "opencode/claude-opus"),
    writer: { instanceId: id("opencode"), model: "ollama/tiny" },
  },
  {
    name: "local OpenCode chat while Codex is signed in",
    providers: [codex(), openCode()],
    chat: chatOn("opencode", "ollama/qwen3"),
    writer: { instanceId: id("opencode"), model: "ollama/qwen3", options: low },
  },
  {
    name: "Claude chat while Codex is signed in",
    providers: [codex(), claude()],
    chat: chatOn("claudeAgent", "claude-opus-5-6"),
    writer: { instanceId: id("claudeAgent"), model: HAIKU },
  },
  {
    name: "Claude chat on a custom model",
    providers: [claude({ models: [catalogModel("glm-5.3", true)] })],
    chat: chatOn("claudeAgent", "glm-5.3"),
    writer: { instanceId: id("claudeAgent"), model: "glm-5.3", options: low },
  },
  {
    name: "chat account at its limit",
    providers: [codex(), claude(atLimit)],
    chat: chatOn("claudeAgent", "claude-opus-5-6"),
    writer: null,
  },
  {
    name: "chat account that cannot write short texts",
    providers: [codex(), providerSnapshot("fx", { supportsTextGeneration: false })],
    chat: chatOn("fx", "default"),
    writer: null,
  },
  {
    name: "chat account off for the project",
    providers: [codex(), claude()],
    chat: chatOn("claudeAgent", "claude-opus-5-6"),
    offForProject: "claudeAgent",
    writer: null,
  },
  {
    name: "explicit choice, whatever the chat runs on",
    providers: [codex(), openCode()],
    chat: chatOn("opencode", "ollama/qwen3"),
    chosen: chatOn("codex", "gpt-6.1-terra"),
    writer: chatOn("codex", "gpt-6.1-terra"),
  },
  {
    name: "explicit choice still starting",
    providers: [codex({ installed: false, status: "warning", auth: { status: "unknown" } })],
    chosen: chatOn("codex", "gpt-6.1-terra"),
    writer: chatOn("codex", "gpt-6.1-terra"),
  },
  {
    name: "explicit choice at its limit",
    providers: [codex(atLimit), claude()],
    chat: chatOn("claudeAgent", "claude-opus-5-6"),
    chosen: chatOn("codex", "gpt-6.1-terra"),
    writer: null,
  },
  {
    name: "no chat, a default model",
    providers: [codex(), openCode()],
    defaultModel: chatOn("opencode", "ollama/qwen3"),
    writer: { instanceId: id("opencode"), model: "ollama/qwen3", options: low },
  },
  {
    name: "no chat and no default model, one account",
    providers: [claude()],
    writer: { instanceId: id("claudeAgent"), model: HAIKU },
  },
  {
    name: "no chat and no default model, two accounts",
    providers: [codex(), claude()],
    writer: null,
  },
  {
    name: "no chat and no default model, only OpenCode",
    providers: [openCode()],
    writer: null,
  },
];

const routingLayer = (
  providers: ReadonlyArray<ServerProvider>,
  calls: ModelSelection[],
  reply: string,
  settingsLayer: ReturnType<typeof ServerSettings.layerTest>,
) =>
  Layer.mergeAll(
    layerProviderInstanceRegistry(
      providers.map((snapshot): ProviderInstance => ({
        instanceId: snapshot.instanceId,
        driverKind: snapshot.driver,
        continuationIdentity: {
          driverKind: snapshot.driver,
          continuationKey: snapshot.instanceId,
        },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(snapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(snapshot.instanceId, snapshot.driver),
        textGeneration: makeRecordingTextGeneration(calls, reply),
      })),
    ),
    TextGenerators.layer.pipe(
      Layer.provide(
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("unexpected http request")),
        ),
      ),
      Layer.provide(NodeServices.layer),
      Layer.provide(NodeCrypto.layer),
    ),
    layerEmptySourceControlRegistry,
    ProviderInstallationGate.layer,
  ).pipe(Layer.provideMerge(settingsLayer));

it.effect.each(ROUTING_CASES)("who writes a chat title: $name", (testCase) =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("project-a");
    const calls: ModelSelection[] = [];
    const settingsLayer = ServerSettings.layerTest({
      providerInstances: Object.fromEntries(
        testCase.providers.map(({ instanceId, driver }) => [instanceId, { driver, enabled: true }]),
      ),
      ...(testCase.defaultModel ? { defaultModelSelection: testCase.defaultModel } : {}),
      ...(testCase.offForProject
        ? {
            projectSettingsOverrides: {
              [projectId]: {
                providerInstances: { [id(testCase.offForProject)]: { enabled: false } },
              },
            },
          }
        : {}),
    });
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        routingLayer(
          testCase.providers,
          calls,
          JSON.stringify({ title: "Generated title" }),
          settingsLayer,
        ),
      ),
    );
    const generated = yield* service
      .generateThreadTitle({
        cwd: "/tmp",
        message: "hello",
        linkedContext: "",
        modelSelection: testCase.chosen ?? null,
        chatModelSelection: testCase.chat,
        projectId,
      })
      .pipe(Effect.result);
    expect(calls).toEqual(testCase.writer === null ? [] : [testCase.writer]);
    if (Result.isFailure(generated)) {
      expect(testCase.writer).toBeNull();
      expect(TextGeneration.wasNotSent(generated.failure)).toBe(true);
    }
  }),
);

it.effect.each([
  { what: "a Claude plan without extra usage", extraUsage: false, writer: HAIKU },
  {
    what: "a Codex plan without extra usage",
    extraUsage: false,
    chatDriver: "codex",
    writer: DEFAULT_TEXT_GENERATION_MODEL,
  },
  { what: "a plan with extra usage", extraUsage: true, writer: null },
  { what: "a plan that does not say", extraUsage: undefined, writer: null },
  { what: "an API key", extraUsage: false, billing: undefined, writer: null },
  { what: "a chosen account by API key", extraUsage: false, chosen: "codex", writer: null },
])("a brief costs nothing extra: $what", ({ extraUsage, writer, ...testCase }) =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const billing = "billing" in testCase ? testCase.billing : ("subscription" as const);
    const usageLimits = {
      checkedAt: "1970-01-01T00:00:00.000Z",
      windows: [],
      ...(extraUsage === undefined ? {} : { extraUsage }),
    };
    const providers = [
      codex({
        auth: {
          status: "authenticated",
          ...(testCase.chatDriver === "codex" ? { billing: "subscription" as const } : {}),
        },
        usageLimits,
      }),
      claude({
        auth: { status: "authenticated", ...(billing === undefined ? {} : { billing }) },
        usageLimits,
        models: ["claude-opus-5-6", "claude-sonnet-5-6", HAIKU].map((slug) => catalogModel(slug)),
      }),
    ];
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        routingLayer(
          providers,
          calls,
          JSON.stringify({
            rules: ["Never push to main"],
            decisions: [],
            work: [],
            done: [],
            where: [],
            how: [],
          }),
          ServerSettings.layerTest({}),
        ),
      ),
    );
    const result = yield* service
      .generateHandoffBrief({
        cwd: "/tmp",
        chat: "hello",
        modelSelection: testCase.chosen === undefined ? null : chatOn("codex", "gpt-6.1-terra"),
        chatModelSelection:
          testCase.chatDriver === "codex"
            ? chatOn("codex", "gpt-6.1-terra")
            : chatOn("claudeAgent", "claude-opus-5-6"),
      })
      .pipe(Effect.result);
    expect(calls.map(({ model }) => model)).toEqual(writer === null ? [] : [writer]);
    expect(Result.isSuccess(result)).toBe(writer !== null);
  }),
);

it.effect.each(["openrouter", "opencode"] as const)(
  "a review guide aimed at %s says what is missing instead of picking another agent",
  (writer) =>
    Effect.gen(function* () {
      const claude = ProviderInstanceId.make("claudeAgent");
      const driver = ProviderDriverKind.make("claudeAgent");
      const calls: ModelSelection[] = [];
      const claudeSnapshot: ServerProvider = {
        instanceId: claude,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      };
      const instance = {
        instanceId: claude,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: claude },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(claudeSnapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(claude, driver),
        investigatesCheckout: true,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] })),
      } satisfies ProviderInstance;
      const writerId = ProviderInstanceId.make(writer);
      const openCodeDriver = ProviderDriverKind.make("opencode");
      const openCode = {
        ...instance,
        instanceId: writerId,
        driverKind: openCodeDriver,
        continuationIdentity: { driverKind: openCodeDriver, continuationKey: writerId },
        snapshot: makeStaticSnapshot({
          ...claudeSnapshot,
          instanceId: writerId,
          driver: openCodeDriver,
          supportsTextGeneration: true,
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(writerId, openCodeDriver),
        investigatesCheckout: false,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] }), {
          investigatesCheckout: false,
        }),
      } satisfies ProviderInstance;
      const serviceWith = (instances: ReadonlyArray<ProviderInstance>) =>
        TextGeneration.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              layerProviderInstanceRegistry(instances),
              TextGenerators.layer.pipe(
                Layer.provide(
                  Layer.succeed(
                    HttpClient.HttpClient,
                    HttpClient.make(() => Effect.die("a text generator cannot investigate")),
                  ),
                ),
                Layer.provide(NodeServices.layer),
                Layer.provide(NodeCrypto.layer),
              ),
              layerEmptySourceControlRegistry,
              ProviderInstallationGate.layer,
            ).pipe(
              Layer.provideMerge(
                ServerSettings.layerTest({
                  textGenerators: {
                    [ProviderInstanceId.make("openrouter")]: {
                      kind: "openaiCompatible",
                      baseUrl: "https://openrouter.test/v1",
                      apiKey: "test-key",
                      enabled: true,
                    },
                  },
                }),
              ),
            ),
          ),
        );
      const input = {
        cwd: "/tmp",
        projectCwd: "/tmp",
        number: 1,
        title: "Change",
        description: "",
        baseBranch: "main",
        baseCommit: "abc",
        settledReview: "",
        modelSelection: { instanceId: writerId, model: "some/model" },
      };
      const writers = writer === "opencode" ? [openCode] : [];
      const failure = yield* Effect.flip(
        (yield* serviceWith([...writers, instance])).generateReviewGuide(input),
      );
      expect(calls).toEqual([]);
      expect(failure.detail).toMatch(
        /^Review guides need a coding agent that can read the checkout/,
      );
    }),
);
