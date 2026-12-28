import {
  CloudAgentError,
  type CloudAgent,
  type CloudAgentAccount,
  type CloudAgentArchiveInput,
  type CloudAgentConversation,
  type CloudAgentList,
  CloudAgentListInput,
  type CloudAgentSendInput,
  type CloudAgentTarget,
  type ProviderInstanceId,
} from "@concordia/contracts";
import type { ProviderInstance } from "@concordia/provider-core/server/driver";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { makeCloudAgentStarters } from "./cloudAgentStarters.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";

// Every open window asks, and each read starts a Claude process per account.
const LIST_TTL = Duration.seconds(10);
// Each one is a transcript to read. All accounts share them.
const MAX_LATEST_MESSAGES = 12;

const listKey = Schema.fromJsonString(CloudAgentListInput);
const encodeListKey = Schema.encodeSync(listKey);
const decodeListKey = Schema.decodeSync(listKey);

export class CloudAgents extends Context.Service<
  CloudAgents,
  {
    /** Every account's cloud agents. An account that cannot be read says so in its own entry. */
    readonly list: (input: CloudAgentListInput) => Effect.Effect<CloudAgentList>;
    readonly conversation: (
      input: CloudAgentTarget,
    ) => Effect.Effect<CloudAgentConversation, CloudAgentError>;
    readonly send: (input: CloudAgentSendInput) => Effect.Effect<void, CloudAgentError>;
    readonly setArchived: (input: CloudAgentArchiveInput) => Effect.Effect<void, CloudAgentError>;
  }
>()("concordia/provider/CloudAgents") {}

const readAccount = Effect.fn("CloudAgents.readAccount")(function* (
  instance: ProviderInstance,
  cloudAgents: NonNullable<ProviderInstance["cloudAgents"]>,
  input: Parameters<typeof cloudAgents.list>[0],
) {
  const account = {
    instanceId: instance.instanceId,
    displayName: instance.displayName ?? instance.instanceId,
  };
  return yield* cloudAgents.list(input).pipe(
    Effect.map((read): CloudAgentAccount => ({ ...account, state: "read", ...read })),
    Effect.catchTags({
      CloudAgentError: (error) =>
        Effect.logWarning("Could not read an account's cloud agents.", {
          instanceId: instance.instanceId,
          reason: error.reason,
        }).pipe(
          Effect.when(Effect.succeed(error.reason !== "notAllowed")),
          Effect.as<CloudAgentAccount>({
            ...account,
            state: error.reason === "notAllowed" ? "notAllowed" : "unreadable",
            agents: [],
            truncated: false,
          }),
        ),
    }),
  );
});

const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;

  const startersOf = yield* makeCloudAgentStarters;

  /** Adds to each of these agents the chat that started it. */
  const starterAdder = (agents: ReadonlyArray<CloudAgent>) =>
    startersOf(agents.flatMap(({ scheduleId }) => scheduleId ?? [])).pipe(
      Effect.map((starters) => (agent: CloudAgent): CloudAgent => {
        const startedBy = agent.scheduleId && starters.get(agent.scheduleId);
        return startedBy ? { ...agent, startedBy } : agent;
      }),
    );

  const lists = yield* Cache.make({
    capacity: 20,
    timeToLive: LIST_TTL,
    lookup: Effect.fn("CloudAgents.read")(function* (key: string) {
      const { archived, latestMessages, startedBy } = decodeListKey(key);
      let left = MAX_LATEST_MESSAGES;
      const claim = (agents: ReadonlyArray<CloudAgent>) => {
        const claimed = agents.slice(0, left);
        left -= claimed.length;
        return claimed;
      };
      const ofChat = (agents: ReadonlyArray<CloudAgent>) =>
        agents.filter((agent) => agent.startedBy?.threadId === startedBy?.threadId);
      const input = {
        archived: archived === true,
        ...(startedBy
          ? {
              chooseLatestMessages: (agents: ReadonlyArray<CloudAgent>) =>
                starterAdder(agents).pipe(Effect.map((add) => claim(ofChat(agents.map(add))))),
            }
          : latestMessages
            ? {
                chooseLatestMessages: (agents: ReadonlyArray<CloudAgent>) =>
                  Effect.sync(() =>
                    claim(
                      agents.filter(
                        ({ status, turnEnd }) => status === "working" || turnEnd === "waiting",
                      ),
                    ),
                  ),
              }
            : {}),
      };
      return yield* registry.listInstances.pipe(
        Effect.map((instances) => {
          // Two instances on one login would list every agent twice.
          const seen = new Set<string>();
          return instances.flatMap((instance) => {
            if (startedBy && !startedBy.instanceIds.includes(instance.instanceId)) return [];
            const { continuationKey } = instance.continuationIdentity;
            if (!instance.enabled || !instance.cloudAgents || seen.has(continuationKey)) return [];
            seen.add(continuationKey);
            return [{ instance, cloudAgents: instance.cloudAgents }];
          });
        }),
        Effect.flatMap((accounts) =>
          Effect.forEach(
            accounts,
            ({ instance, cloudAgents }) => readAccount(instance, cloudAgents, input),
            { concurrency: 4 },
          ),
        ),
        Effect.flatMap((accounts) =>
          starterAdder(accounts.flatMap(({ agents }) => agents)).pipe(
            Effect.map((add): CloudAgentList => ({
              accounts: accounts.map((account) => {
                const agents = account.agents.map(add);
                return { ...account, agents: startedBy ? ofChat(agents) : agents };
              }),
            })),
          ),
        ),
      );
    }),
  });

  const cloudAgentsOf = Effect.fn("CloudAgents.of")(function* (instanceId: ProviderInstanceId) {
    const instance = yield* registry.getInstance(instanceId);
    if (!instance?.enabled || instance.cloudAgents === undefined) {
      return yield* new CloudAgentError({ reason: "unavailable" });
    }
    return instance.cloudAgents;
  });

  return CloudAgents.of({
    list: Effect.fn("CloudAgents.list")(function* (input) {
      return yield* Cache.get(lists, encodeListKey(input));
    }),
    conversation: Effect.fn("CloudAgents.conversation")(function* (input) {
      return yield* (yield* cloudAgentsOf(input.instanceId)).conversation(input.agentId);
    }),
    send: Effect.fn("CloudAgents.send")(function* (input) {
      yield* (yield* cloudAgentsOf(input.instanceId)).send(input.agentId, input.text);
      yield* Cache.invalidateAll(lists);
    }),
    setArchived: Effect.fn("CloudAgents.setArchived")(function* (input) {
      yield* (yield* cloudAgentsOf(input.instanceId)).setArchived(input.agentId, input.archived);
      yield* Cache.invalidateAll(lists);
    }),
  });
});

export const layer = Layer.effect(CloudAgents, make);
