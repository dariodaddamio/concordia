import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@concordia/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  refreshEveryUntilFinal,
  revalidateOnMount,
} from "@concordia/client-runtime/state/runtime";
import {
  type OrchestrationV2PendingBackgroundTask,
  WS_METHODS,
  type CloudAgent,
  type CloudAgentAccount,
  type CloudAgentListInput,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import {
  backgroundWorkHoldsCompletion,
  isPullRequestWatchTask,
} from "@concordia/shared/orchestrationV2PendingBackgroundWork";
import { shallow } from "zustand/shallow";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, part, plural, useMessages } from "gt-react";
import { useEffect, useRef } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import {
  readHiddenNavigationEntries,
  subscribeHiddenNavigationEntries,
} from "../hooks/useHiddenNavigationEntries";
import { useStableCallback } from "../hooks/useStableCallback";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";
import { environmentThreadShells } from "./threads";

const LIST_STALE_MS = 30_000;

export const cloudAgentEnvironment = {
  // A read starts a Claude process per account on the server, so the sidebar's mark repeats it
  // seldom; the page asks more often and for more, see `openPageList`.
  list: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:cloud-agents:list",
    tag: WS_METHODS.cloudAgentsList,
    asksOnlyWhileShown: true,
    staleTimeMs: LIST_STALE_MS,
    idleTtlMs: 10 * 60_000,
    refreshIntervalMs: 5 * 60_000,
  }),
  conversation: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:cloud-agents:conversation",
    tag: WS_METHODS.cloudAgentsConversation,
    asksOnlyWhileShown: true,
    staleTimeMs: 15_000,
    idleTtlMs: 10 * 60_000,
    refreshIntervalMs: 60_000,
  }),
  pictures: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:cloud-agents:pictures",
    tag: WS_METHODS.cloudAgentsPictures,
    asksOnlyWhileShown: true,
    staleTimeMs: 60_000,
    idleTtlMs: 60_000,
  }),
  start: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:cloud-agents:start",
    tag: WS_METHODS.cloudAgentsStart,
  }),
  bringHere: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:cloud-agents:bring-here",
    tag: WS_METHODS.cloudAgentsBringHere,
  }),
  send: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:cloud-agents:send",
    tag: WS_METHODS.cloudAgentsSend,
  }),
  setArchived: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:cloud-agents:set-archived",
    tag: WS_METHODS.cloudAgentsSetArchived,
  }),
};

export interface CloudAgentEntry extends CloudAgent {
  readonly environmentId: EnvironmentId;
  readonly instanceId: CloudAgentAccount["instanceId"];
  readonly account: string;
}

export interface CloudAgentsView {
  readonly agents: ReadonlyArray<CloudAgentEntry>;
  readonly accounts: ReadonlyArray<CloudAgentAccount & { readonly environmentId: EnvironmentId }>;
  /** No server has answered yet. */
  readonly loading: boolean;
  readonly refreshing: boolean;
  /** A connected server did not answer, so its agents are missing here. */
  readonly failed: boolean;
}

const cloudAgentServersAtom = Atom.make((get) =>
  [...get(environmentPresentations.serverConfigsAtom)].flatMap(([environmentId, config]) =>
    config.environment.capabilities.cloudAgents === true ? [environmentId] : [],
  ),
);

type ListedView = "sidebar" | "page" | "archivedPage";
const LIST_INPUTS: Record<ListedView, CloudAgentListInput> = {
  sidebar: {},
  page: { latestMessages: true },
  archivedPage: { archived: true },
};
const viewList = (environmentId: EnvironmentId, view: ListedView) =>
  cloudAgentEnvironment.list({ environmentId, input: LIST_INPUTS[view] });

/** A list while its page is open: read again on opening, and more often than for the mark. */
const openPageList = Atom.family((key: string) => {
  const { environmentId, view } = JSON.parse(key) as {
    readonly environmentId: EnvironmentId;
    readonly view: ListedView;
  };
  return viewList(environmentId, view).pipe(
    refreshEveryUntilFinal(2 * 60_000, () => false),
    revalidateOnMount(LIST_STALE_MS),
  );
});

/** Agents started from here, shown until the account's list has them. */
const startedHereAtom = Atom.keepAlive(Atom.make<ReadonlyArray<CloudAgentEntry>>([]));

export const rememberStartedCloudAgent = (agent: CloudAgentEntry) =>
  appAtomRegistry.update(startedHereAtom, (agents) => [...agents, agent]);

export const forgetStartedCloudAgent = (id: string) =>
  appAtomRegistry.update(startedHereAtom, (agents) =>
    agents.some((agent) => agent.id === id) ? agents.filter((agent) => agent.id !== id) : agents,
  );

const cloudAgentsAtom = Atom.family((view: ListedView) =>
  Atom.make((get): CloudAgentsView => {
    const results = get(cloudAgentServersAtom).map((environmentId) => ({
      environmentId,
      result: get(
        view === "sidebar"
          ? viewList(environmentId, view)
          : openPageList(JSON.stringify({ environmentId, view })),
      ),
    }));
    const accounts = results.flatMap(({ environmentId, result }) => {
      const read = AsyncResult.getOrElse(result, () => null);
      // The agents' latest words take longer to read, so the plain list is there first.
      const list =
        read === null && view === "page"
          ? AsyncResult.getOrElse(get(viewList(environmentId, "sidebar")), () => null)
          : read;
      return (list?.accounts ?? []).map((account) => ({ ...account, environmentId }));
    });
    // Two servers signed in to one account both list its agents.
    const byId = new Map<string, CloudAgentEntry>();
    for (const { agents, environmentId, instanceId, displayName } of accounts) {
      for (const agent of agents) {
        const known = byId.get(agent.id);
        // Only the server with the chat knows who started it.
        if (known === undefined || (!known.startedBy && agent.startedBy)) {
          byId.set(agent.id, { ...agent, environmentId, instanceId, account: displayName });
        }
      }
    }
    if (view !== "archivedPage") {
      for (const agent of get(startedHereAtom)) {
        if (!byId.has(agent.id)) byId.set(agent.id, agent);
      }
    }
    return {
      agents: [...byId.values()].sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)),
      accounts,
      loading:
        accounts.length === 0 &&
        results.some(({ result }) => result.waiting || result._tag === "Initial"),
      refreshing: results.some(({ result }) => result.waiting),
      failed: results.some(({ result }) => result._tag === "Failure" && !result.waiting),
    };
  }),
);

type CloudAccount = "loading" | "none" | CloudAgentAccount["state"];

const NO_ACCOUNT_ATOM = Atom.make<CloudAccount>("loading");
const cloudAccountAtom = Atom.family((key: string) => {
  const { environmentId, instanceId } = JSON.parse(key) as {
    readonly environmentId: EnvironmentId;
    readonly instanceId: CloudAgentAccount["instanceId"];
  };
  return Atom.make((get): CloudAccount => {
    const result = get(viewList(environmentId, "sidebar"));
    const list = AsyncResult.getOrElse(result, () => null);
    if (list === null) return result._tag === "Failure" ? "unreadable" : "loading";
    const account = list.accounts.find(
      (one) => one.instanceId === instanceId || one.sharedWith?.includes(instanceId),
    );
    return account?.state ?? "none";
  });
});

/** Whether this account runs cloud agents; `none` when its provider has nothing like them. */
export function useCloudAccount(
  account: {
    readonly environmentId: EnvironmentId;
    readonly instanceId: CloudAgentAccount["instanceId"] | null;
  } | null,
): CloudAccount {
  const state = useAtomValue(
    account?.instanceId ? cloudAccountAtom(JSON.stringify(account)) : NO_ACCOUNT_ATOM,
  );
  return account !== null && account.instanceId === null ? "none" : state;
}

const FOLLOW_STARTED_MS = 10_000;
const FOLLOW_STARTED_AT_MOST_MS = 5 * 60_000;

/** Reads an agent that was just started here often, until it is listed and wrote something. */
export function useFollowStartedCloudAgent(
  agent: CloudAgentEntry,
  wrote: boolean,
  read: () => void,
) {
  const started = useAtomValue(startedHereAtom, (agents) =>
    agents.find((one) => one.id === agent.id),
  );
  // Until the list has the agent, the page shows the entry that was made here.
  const startedAt = wrote && started !== agent ? undefined : started?.createdAt;
  const readStable = useStableCallback(read);
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- a timer that asks the server while the agent starts
  useEffect(() => {
    if (startedAt === undefined) return;
    const timer = setInterval(() => {
      if (Date.now() - Date.parse(startedAt) > FOLLOW_STARTED_AT_MOST_MS) clearInterval(timer);
      readStable();
      refreshCloudAgents();
    }, FOLLOW_STARTED_MS);
    return () => clearInterval(timer);
  }, [readStable, startedAt]);
}

export function useCloudAgents(archived: boolean): CloudAgentsView {
  return useAtomValue(cloudAgentsAtom(archived ? "archivedPage" : "page"));
}

/** Reads every list again: archiving moves an agent from one to the other. */
export function refreshCloudAgents() {
  for (const environmentId of appAtomRegistry.get(cloudAgentServersAtom)) {
    for (const view of ["sidebar", "page", "archivedPage"] as const) {
      appAtomRegistry.refresh(viewList(environmentId, view));
    }
  }
}

export type CloudAgentGroup = "working" | "needsYou" | "withChat" | "quiet" | "finished";

/** Whose turn it is. A chat reads the results of the agents it started and answers them. */
export function cloudAgentGroup(
  agent: Pick<CloudAgent, "status" | "turnEnd" | "startedBy">,
): CloudAgentGroup {
  switch (agent.status) {
    case "needsInput":
    case "failed":
      return agent.startedBy ? "withChat" : "needsYou";
    // Its turn also ends while it waits for its own tests, and then it goes on by itself.
    case "idle":
      return agent.turnEnd === "waiting"
        ? "working"
        : agent.turnEnd === "done"
          ? "finished"
          : "quiet";
    // A state this version does not know must not read as finished.
    default:
      return "working";
  }
}

const FORGOTTEN_AFTER_MS = 3 * 24 * 60 * 60_000;

/** It has waited so long that it no longer calls for the user; the page offers to archive it. */
export const cloudAgentIsForgotten = (
  agent: Pick<CloudAgent, "status" | "startedBy" | "lastActiveAt">,
  nowMs: number,
) =>
  cloudAgentGroup(agent) === "needsYou" &&
  nowMs - Date.parse(agent.lastActiveAt) > FORGOTTEN_AFTER_MS;

const cloudAgentSummaryAtom = Atom.make((get) => {
  const { accounts, agents: all } = get(cloudAgentsAtom("sidebar"));
  const now = Date.now();
  const agents = all.filter((agent) => !cloudAgentIsForgotten(agent, now));
  const count = (group: CloudAgentGroup) =>
    agents.filter((agent) => cloudAgentGroup(agent) === group).length;
  return JSON.stringify({
    hasAccounts: accounts.length > 0,
    needsYou: count("needsYou"),
    working: count("working"),
  });
});

export function useCloudAgentSummary() {
  return JSON.parse(useAtomValue(cloudAgentSummaryAtom)) as {
    readonly hasAccounts: boolean;
    readonly needsYou: number;
    readonly working: number;
  };
}

const markHiddenAtom = Atom.make((get) => {
  const isHidden = () => readHiddenNavigationEntries().includes("cloudAgents");
  get.addFinalizer(subscribeHiddenNavigationEntries(() => get.setSelf(isHidden())));
  return isHidden();
});

const NEVER_ATOM = Atom.make(false);
const NO_AGENTS: ReadonlyArray<CloudAgentEntry> = [];
// Chats live from the read that the sidebar's mark makes anyway. Who hid the mark has no such read.
const startedAgentsAtom = Atom.make((get) =>
  get(markHiddenAtom)
    ? NO_AGENTS
    : get(cloudAgentsAtom("sidebar")).agents.filter((agent) => agent.startedBy !== undefined),
);

/** A command that a chat waits for, and since when, as far as that is known. */
type Wait = Pick<OrchestrationV2PendingBackgroundTask, "kind" | "taskId" | "awaited" | "awaitedAt">;

const isCommand = (task: Wait) => task.kind !== "subagent" && !isPullRequestWatchTask(task);

/** Only the agent knows which command is a wait and which a dev server, and it says so. */
export const isWaitingCommand = (task: Wait) =>
  isCommand(task) && backgroundWorkHoldsCompletion([task]);

// A chat reads a result before it waits again, and an agent can end its turn in between.
const BEFORE_WAIT_MS = 15 * 60_000;
const QUIET_AT_MOST_MS = 24 * 60 * 60_000;

/** Whether the agent worked while one of these commands waited. */
const ranDuring = (agent: CloudAgent, waits: ReadonlyArray<Wait>) =>
  waits.some(
    ({ awaitedAt }) =>
      awaitedAt !== undefined &&
      Date.parse(agent.lastActiveAt) >= Date.parse(awaitedAt) - BEFORE_WAIT_MS,
  );

/** Whether a chat waits for this agent: it works, or it went quiet while a command waited. */
const isAwaited = (agent: CloudAgent, waits: ReadonlyArray<Wait>) => {
  const group = cloudAgentGroup(agent);
  return group === "working" || (group === "quiet" && ranDuring(agent, waits));
};

const isChatOf = (agent: CloudAgentEntry, { environmentId, threadId }: ScopedThreadRef) =>
  agent.environmentId === environmentId && agent.startedBy?.threadId === threadId;

/** How many cloud agents each chat waits for, by its scoped key. */
const awaitedByChatAtom = Atom.make((get) => {
  const next = new Map<string, number>();
  for (const agent of get(startedAgentsAtom)) {
    if (!agent.startedBy) continue;
    const chat = { environmentId: agent.environmentId, threadId: agent.startedBy.threadId };
    const waits =
      cloudAgentGroup(agent) === "quiet"
        ? (get(environmentThreadShells.quietThreadShellAtom(chat))?.pendingBackgroundTasks ?? [])
        : [];
    if (!isAwaited(agent, waits.filter(isWaitingCommand))) continue;
    const key = scopedThreadKey(chat);
    next.set(key, (next.get(key) ?? 0) + 1);
  }
  const previous = Option.getOrNull(get.self<ReadonlyMap<string, number>>());
  return previous !== null && shallow(previous, next) ? previous : next;
});

function useAwaitedCloudAgentCount(chat: ScopedThreadRef | null): number {
  return useAtomValue(awaitedByChatAtom, (counts) =>
    chat === null ? 0 : (counts.get(scopedThreadKey(chat)) ?? 0),
  );
}

/** Chats whose cloud agents are on an account that cannot be read now, by scoped key. */
const unreadChatsAtom = Atom.make(
  (get): ReadonlySet<string> =>
    new Set(
      get(markHiddenAtom)
        ? []
        : get(cloudAgentsAtom("sidebar")).accounts.flatMap(({ environmentId, unreadChats }) =>
            (unreadChats ?? []).map((threadId) => scopedThreadKey({ environmentId, threadId })),
          ),
    ),
);

export const useCloudAgentsUnread = (chat: ScopedThreadRef | null): boolean =>
  useAtomValue(unreadChatsAtom, (chats) => chat !== null && chats.has(scopedThreadKey(chat)));

export const CLOUD_AGENTS_UNREAD = msg("Its cloud agents could not be read");

/** What a chat says while cloud agents work for it, in the same words wherever it says it. */
export const waitsForCloudAgents = (count: number) =>
  msg`${plural(
    { count },
    {
      one: part`Waiting for ${{ count }} cloud agent`,
      other: part`Waiting for ${{ count }} cloud agents`,
    },
  )}`;

/** What this chat says of the cloud agents it waits for, or null when it waits for none. */
export function useCloudAgentsWaitLabel(chat: ScopedThreadRef | null): string | null {
  const m = useMessages();
  const count = useAwaitedCloudAgentCount(chat);
  const unread = useCloudAgentsUnread(chat);
  if (unread) return m(CLOUD_AGENTS_UNREAD);
  return count === 0 ? null : m(waitsForCloudAgents(count));
}

export interface ChatCloudAgent extends CloudAgentEntry {
  /** Counted in the line that says how many cloud agents the chat waits for. */
  readonly awaited: boolean;
}

/**
 * The agents a chat waits for, then those that ended since the user last wrote to it. While a
 * command runs, nothing tells which agent it is about, so what went quiet that day stays too.
 */
export function chatCloudAgents(
  agents: ReadonlyArray<CloudAgentEntry>,
  lastUserMessageAt: string | null | undefined,
  tasks: ReadonlyArray<Wait>,
): ReadonlyArray<ChatCloudAgent> {
  const since = Date.parse(lastUserMessageAt ?? "");
  const waits = tasks.filter(isWaitingCommand);
  const runsCommand = tasks.some(isCommand);
  const quietSince = Date.now() - QUIET_AT_MOST_MS;
  const entries = agents.map((agent) => ({ ...agent, awaited: isAwaited(agent, waits) }));
  const others = entries.filter((agent) => {
    const lastActive = Date.parse(agent.lastActiveAt);
    return (
      !agent.awaited &&
      (lastActive >= since ||
        ranDuring(agent, waits) ||
        (runsCommand && cloudAgentGroup(agent) === "quiet" && lastActive >= quietSince))
    );
  });
  return [...entries.filter((agent) => agent.awaited), ...others];
}

/**
 * The agents that a waiting command may be about: those that ran while it waited, or, when none
 * did, all that work or went quiet.
 */
export function cloudAgentsOfWait<Agent extends CloudAgent>(
  agents: ReadonlyArray<Agent>,
  wait: Wait,
): ReadonlyArray<Agent> {
  const ran = agents.filter(
    (agent) => cloudAgentGroup(agent) === "working" || ranDuring(agent, [wait]),
  );
  return ran.length > 0 ? ran : agents.filter((agent) => cloudAgentGroup(agent) === "quiet");
}

const NO_CHAT_AGENTS: ReadonlyArray<ChatCloudAgent> = [];

export function useChatCloudAgents(
  chat: ScopedThreadRef | null,
  lastUserMessageAt: string | null | undefined,
  tasks: ReadonlyArray<Wait>,
): ReadonlyArray<ChatCloudAgent> {
  const started = useAtomValue(startedAgentsAtom);
  const own = chat === null ? NO_AGENTS : started.filter((agent) => isChatOf(agent, chat));
  return own.length === 0 ? NO_CHAT_AGENTS : chatCloudAgents(own, lastUserMessageAt, tasks);
}

/** One chat's agents with their latest words, read while its opened list is on screen. */
const openChatList = Atom.family((key: string) => {
  const { environmentId, ...startedBy } = JSON.parse(key) as ScopedThreadRef & {
    readonly instanceIds: ReadonlyArray<CloudAgentAccount["instanceId"]>;
  };
  const own = cloudAgentEnvironment.list({ environmentId, input: { startedBy } }).pipe(
    refreshEveryUntilFinal(2 * 60_000, () => false),
    revalidateOnMount(LIST_STALE_MS),
  );
  return Atom.make((get) => {
    const read = (result: Atom.Type<typeof own>) =>
      (AsyncResult.getOrElse(result, () => null)?.accounts ?? []).flatMap(({ agents }) => agents);
    const agents = new Map(read(get(own)).map((agent) => [agent.id, agent]));
    // What the page read before is there at once. Asking for a list it has not read would read it.
    const pageList = viewList(environmentId, "page");
    if (get.registry.getNodes().has(pageList)) {
      for (const agent of read(get(pageList))) {
        const known = agents.get(agent.id);
        if (!known) agents.set(agent.id, agent);
        else if (!known.latestMessage && agent.latestMessage)
          agents.set(agent.id, { ...known, latestMessage: agent.latestMessage });
      }
    }
    return agents;
  });
});

export function useOpenChatCloudAgents(
  chat: ScopedThreadRef,
  listed: ReadonlyArray<CloudAgentEntry>,
): ReadonlyArray<CloudAgentEntry> {
  const instanceIds = [...new Set(listed.map(({ instanceId }) => instanceId))].sort();
  const read = useAtomValue(openChatList(JSON.stringify({ ...chat, instanceIds })));
  const agents = listed.map(({ environmentId, instanceId, account, ...agent }) => ({
    // The newer answer as a whole: what it leaves out no longer holds.
    ...(read.get(agent.id) ?? agent),
    environmentId,
    instanceId,
    account,
  }));
  const changed = agents
    .filter((agent, index) => cloudAgentGroup(agent) !== cloudAgentGroup(listed[index]!))
    .map(({ id }) => id)
    .join();
  const { environmentId } = chat;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the server's newer answer makes the list behind the closed line and the sidebar old, so that one is read again, once per change
  useEffect(() => {
    if (changed !== "") appAtomRegistry.refresh(viewList(environmentId, "sidebar"));
  }, [changed, environmentId]);
  return agents;
}

const chatReadsAgentsAtom = Atom.family((key: string) => {
  const { instanceId, ...chat } = JSON.parse(key) as ScopedThreadRef & {
    readonly instanceId: string;
  };
  return Atom.make((get) => {
    if (get(markHiddenAtom)) return false;
    const { accounts, agents } = get(cloudAgentsAtom("sidebar"));
    return (
      agents.some((agent) => isChatOf(agent, chat)) ||
      accounts.some(
        (account) =>
          account.environmentId === chat.environmentId &&
          account.instanceId === instanceId &&
          account.state === "read",
      )
    );
  });
});

/** Reads the list once more when a turn ends that could have started or read a cloud agent. */
export function useCloudAgentsAfterTurn(
  chat: ScopedThreadRef | null,
  instanceId: string | null,
  turnEndedAt: string | null,
) {
  const reads = useAtomValue(
    chat === null || instanceId === null
      ? NEVER_ATOM
      : chatReadsAgentsAtom(JSON.stringify({ ...chat, instanceId })),
  );
  const chatKey = chat === null ? null : scopedThreadKey(chat);
  const environmentId = chat?.environmentId;
  const seen = useRef({ chatKey, turnEndedAt });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- the end of a turn arrives from the server, and what it started is only known on another one
  useEffect(() => {
    const before = seen.current;
    seen.current = { chatKey, turnEndedAt };
    if (!reads || environmentId === undefined || turnEndedAt === null) return;
    if (before.chatKey !== chatKey || before.turnEndedAt === turnEndedAt) return;
    appAtomRegistry.refresh(viewList(environmentId, "sidebar"));
  }, [chatKey, environmentId, reads, turnEndedAt]);
}
