import {
  CloudAgentError,
  type CloudAgent,
  type CloudAgentAccount,
  type CloudAgentArchiveInput,
  type CloudAgentBringInput,
  type CloudAgentBrought,
  type CloudAgentConversation,
  type CloudAgentList,
  CloudAgentListInput,
  type CloudAgentPictures,
  type CloudAgentSendInput,
  type CloudAgentStarted,
  type CloudAgentStartInput,
  type CloudAgentTarget,
  GitCommandError,
  type ProviderInstanceId,
  type ThreadId,
} from "@concordia/contracts";
import type { ProviderInstance } from "@concordia/provider-core/server/driver";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import * as AgentSessionImporter from "../project/AgentSessionImporter.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import { type CloudAgentStarts, makeCloudAgentStarters } from "./cloudAgentStarters.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";

// Every open window asks, and each read starts a Claude process per account.
const LIST_TTL = Duration.seconds(10);
// Each one is a transcript to read. All accounts share them.
const MAX_LATEST_MESSAGES = 12;

const isGitCommandError = Schema.is(GitCommandError);

const listKey = Schema.fromJsonString(CloudAgentListInput);
const encodeListKey = Schema.encodeSync(listKey);
const decodeListKey = Schema.decodeSync(listKey);

const DAY_MS = 24 * 60 * 60_000;

/** It works or goes on by itself. After a day without a sign it no longer counts. */
export const cloudAgentIsUnderWay = (agent: CloudAgent, nowMs: number) =>
  agent.status !== "failed" &&
  agent.status !== "needsInput" &&
  (agent.status !== "idle" || agent.turnEnd === "waiting") &&
  nowMs - Date.parse(agent.lastActiveAt) < DAY_MS;

interface ReadOptions {
  /** Every account when absent. */
  readonly instanceIds?: ReadonlySet<ProviderInstanceId>;
  /** The agents whose newest message is read too. */
  readonly wantsLatestMessage?: (agent: CloudAgent) => boolean;
}

export class CloudAgents extends Context.Service<
  CloudAgents,
  {
    /** Every account's cloud agents. An account that cannot be read says so in its own entry. */
    readonly list: (input: CloudAgentListInput) => Effect.Effect<CloudAgentList>;
    /** `list` as it is now, for the monitor: not from the cache, and only what it asks for. */
    readonly readNow: (options: ReadOptions) => Effect.Effect<CloudAgentList>;
    /** What clients read of the current agents, so that the monitor learns from it for free. */
    readonly clientReads: Stream.Stream<CloudAgentList>;
    /** The start of each cloud agent that a chat asked for, by the provider's id of that start. */
    readonly starts: Effect.Effect<CloudAgentStarts>;
    readonly conversation: (
      input: CloudAgentTarget,
    ) => Effect.Effect<CloudAgentConversation, CloudAgentError>;
    readonly pictures: (
      input: CloudAgentTarget,
    ) => Effect.Effect<CloudAgentPictures, CloudAgentError>;
    /** Starts an agent on this account, from the checkout's branch as GitHub has it. */
    readonly start: (
      input: CloudAgentStartInput,
    ) => Effect.Effect<CloudAgentStarted, CloudAgentError>;
    /**
     * Copies an agent's conversation into a chat of this project, in a worktree on its branch. The
     * agent itself goes on where it is.
     */
    readonly bringHere: (
      input: CloudAgentBringInput,
    ) => Effect.Effect<CloudAgentBrought, CloudAgentError>;
    readonly send: (input: CloudAgentSendInput) => Effect.Effect<void, CloudAgentError>;
    readonly setArchived: (input: CloudAgentArchiveInput) => Effect.Effect<void, CloudAgentError>;
  }
>()("concordia/provider/CloudAgents") {}

const readAccount = Effect.fn("CloudAgents.readAccount")(function* (
  instance: ProviderInstance,
  cloudAgents: NonNullable<ProviderInstance["cloudAgents"]>,
  sharedWith: ReadonlyArray<ProviderInstanceId>,
  input: Parameters<typeof cloudAgents.list>[0],
) {
  const account = {
    instanceId: instance.instanceId,
    ...(sharedWith.length > 0 ? { sharedWith } : {}),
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

  const projects = yield* ProjectService.ProjectService;
  const git = yield* GitWorkflowService.GitWorkflowService;
  const importer = yield* AgentSessionImporter.AgentSessionImporter;
  const setupScripts = yield* ProjectSetupScriptRunner.ProjectSetupScriptRunner;

  const { startersOf, starts, chatsSince } = yield* makeCloudAgentStarters;
  const clientReads = yield* PubSub.sliding<CloudAgentList>(4);
  /** The chats that waited for an account's agents when it was last read. */
  const waitingChats = new Map<ProviderInstanceId, ReadonlyArray<ThreadId>>();

  /** Adds to each of these agents the chat that started it. */
  const starterAdder = (agents: ReadonlyArray<CloudAgent>) =>
    startersOf(agents.flatMap(({ id, scheduleId }) => (scheduleId ? [id, scheduleId] : [id]))).pipe(
      Effect.map((starters) => (agent: CloudAgent): CloudAgent => {
        const startedBy = starters.get(agent.id) ?? starters.get(agent.scheduleId ?? "");
        return startedBy ? { ...agent, startedBy } : agent;
      }),
    );

  const read = Effect.fn("CloudAgents.read")(function* (
    { archived, latestMessages, startedBy }: CloudAgentListInput,
    { instanceIds, wantsLatestMessage }: ReadOptions = {},
  ) {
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
      ...(startedBy || wantsLatestMessage
        ? {
            chooseLatestMessages: (agents: ReadonlyArray<CloudAgent>) =>
              starterAdder(agents).pipe(
                Effect.map((add) => {
                  const known = agents.map(add);
                  return claim(
                    wantsLatestMessage ? known.filter(wantsLatestMessage) : ofChat(known),
                  );
                }),
              ),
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
        const seen = new Map<string, Array<ProviderInstanceId>>();
        return instances.flatMap((instance) => {
          if (startedBy && !startedBy.instanceIds.includes(instance.instanceId)) return [];
          if (instanceIds && !instanceIds.has(instance.instanceId)) return [];
          const { continuationKey } = instance.continuationIdentity;
          if (!instance.enabled || !instance.cloudAgents) return [];
          const known = seen.get(continuationKey);
          if (known) {
            known.push(instance.instanceId);
            return [];
          }
          const sharedWith: Array<ProviderInstanceId> = [];
          seen.set(continuationKey, sharedWith);
          return [{ instance, cloudAgents: instance.cloudAgents, sharedWith }];
        });
      }),
      Effect.flatMap((accounts) =>
        Effect.forEach(
          accounts,
          ({ instance, cloudAgents, sharedWith }) =>
            readAccount(instance, cloudAgents, sharedWith, input),
          { concurrency: 4 },
        ),
      ),
      Effect.flatMap((accounts) =>
        Effect.gen(function* () {
          const add = yield* starterAdder(accounts.flatMap(({ agents }) => agents));
          const now = yield* Clock.currentTimeMillis;
          const withChats = yield* Effect.forEach(
            accounts,
            Effect.fnUntraced(function* (account): Effect.fn.Return<CloudAgentAccount> {
              if (account.state === "unreadable") {
                const unreadChats =
                  waitingChats.get(account.instanceId) ??
                  (yield* chatsSince(
                    [account.instanceId, ...(account.sharedWith ?? [])],
                    now - DAY_MS,
                  ));
                return unreadChats.length > 0 ? { ...account, unreadChats } : account;
              }
              const agents = account.agents.map(add);
              if (!archived) {
                const underWay = agents.filter((agent) => cloudAgentIsUnderWay(agent, now));
                waitingChats.set(account.instanceId, [
                  ...new Set(underWay.flatMap(({ startedBy }) => startedBy?.threadId ?? [])),
                ]);
              }
              return { ...account, agents: startedBy ? ofChat(agents) : agents };
            }),
          );
          return { accounts: withChats };
        }),
      ),
    );
  });

  const lists = yield* Cache.make({
    capacity: 20,
    timeToLive: LIST_TTL,
    lookup: Effect.fnUntraced(function* (key: string) {
      const input = decodeListKey(key);
      const list = yield* read(input);
      if (!input.archived && !input.startedBy) yield* PubSub.publish(clientReads, list);
      return list;
    }),
  });

  const cloudAgentsOf = Effect.fn("CloudAgents.of")(function* (instanceId: ProviderInstanceId) {
    const instance = yield* registry.getInstance(instanceId);
    if (!instance?.enabled || instance.cloudAgents === undefined) {
      return yield* new CloudAgentError({ reason: "unavailable" });
    }
    return instance.cloudAgents;
  });

  const notBrought = (cause: unknown) => {
    const detail = isGitCommandError(cause) ? cause.detail : undefined;
    return new CloudAgentError({ reason: "notBrought", cause, ...(detail ? { detail } : {}) });
  };

  /** A worktree on the agent's branch, from what it pushed. */
  const checkOutBranch = Effect.fn("CloudAgents.checkOutBranch")(function* (
    cwd: string,
    branch: string,
  ) {
    const remoteName = yield* git.resolvePrimaryRemoteName(cwd).pipe(Effect.mapError(notBrought));
    const onRemote = yield* git
      .remoteBranchExists({ cwd, remoteName, refName: branch })
      .pipe(Effect.mapError(notBrought));
    if (!onRemote) return yield* new CloudAgentError({ reason: "noBranch" });
    const known = yield* git.listLocalBranchNames(cwd).pipe(Effect.mapError(notBrought));
    yield* git.fetchRemote({ cwd, remoteName, refName: branch }).pipe(Effect.mapError(notBrought));
    const isNew = !known.includes(branch);
    const { worktree } = yield* git
      .createWorktree({
        cwd,
        path: null,
        ...(isNew
          ? { refName: `${remoteName}/${branch}`, newRefName: branch }
          : { refName: branch }),
      })
      .pipe(
        Effect.mapError((cause) =>
          isNew ? notBrought(cause) : new CloudAgentError({ reason: "branchInUse", cause }),
        ),
      );
    const undo = git
      .removeWorktree({ cwd, path: worktree.path, force: true })
      .pipe(
        Effect.andThen(
          isNew ? git.deleteLocalBranch({ cwd, refName: branch, force: true }) : Effect.void,
        ),
        Effect.ignoreCause({ log: true }),
      );
    return { path: worktree.path, undo };
  });

  const bringHere = Effect.fn("CloudAgents.bringHere")(function* ({
    instanceId,
    agentId,
    projectId,
  }: CloudAgentBringInput) {
    const cloudAgents = yield* cloudAgentsOf(instanceId);
    const project = yield* projects
      .getById(projectId)
      .pipe(
        Effect.mapError(notBrought),
        Effect.flatMap(Effect.fromOption),
        Effect.catchTags({ NoSuchElementError: (cause) => Effect.fail(notBrought(cause)) }),
      );
    const { agents } = yield* cloudAgents.list({ archived: false });
    const branch = agents.find((agent) => agent.id === agentId)?.branch;
    if (branch === undefined) return yield* new CloudAgentError({ reason: "noBranch" });
    const checkout = yield* checkOutBranch(project.workspaceRoot, branch);
    return yield* Effect.gen(function* () {
      const { sessionId, notice } = yield* cloudAgents.copyTo(agentId, checkout.path);
      const threadId = yield* importer
        .importClaudeSession({
          projectId,
          instanceId,
          sessionId,
          worktree: { path: checkout.path, branch },
        })
        .pipe(Effect.mapError(notBrought));
      if (threadId === null) {
        return yield* new CloudAgentError({
          reason: "notBrought",
          detail: "Claude Code copied the conversation, but Concordia could not read the copy.",
        });
      }
      yield* setupScripts
        .runForThread({ threadId, projectId, worktreePath: checkout.path })
        .pipe(Effect.ignoreCause({ log: true }));
      return { threadId, ...(notice ? { notice } : {}) };
      // Nothing refers to the worktree yet, and it would keep the next try from its branch.
    }).pipe(Effect.onError(() => checkout.undo));
  });

  return CloudAgents.of({
    bringHere,
    readNow: Effect.fn("CloudAgents.readNow")(function* (options) {
      return yield* read({}, options);
    }),
    clientReads: Stream.fromPubSub(clientReads),
    starts,
    list: Effect.fn("CloudAgents.list")(function* (input) {
      return yield* Cache.get(lists, encodeListKey(input));
    }),
    conversation: Effect.fn("CloudAgents.conversation")(function* (input) {
      return yield* (yield* cloudAgentsOf(input.instanceId)).conversation(input.agentId);
    }),
    pictures: Effect.fn("CloudAgents.pictures")(function* (input) {
      return yield* (yield* cloudAgentsOf(input.instanceId)).pictures(input.agentId);
    }),
    start: Effect.fn("CloudAgents.start")(function* ({ instanceId, ...input }) {
      const started = yield* (yield* cloudAgentsOf(instanceId)).start(input).pipe(
        // An agent may have started without Concordia knowing, so the list is read anew either way.
        Effect.ensuring(Cache.invalidateAll(lists)),
      );
      return started;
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
