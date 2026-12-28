import { useAtomValue } from "@effect/atom-react";
import {
  ACTIVITY_LABELS,
  type ActivityMeasure,
  chatStateLabel,
  type ChatState,
  computerStrain,
  moreStrained,
  programTitle,
  shareComputer,
  sharedAgentTitle,
  stopEffect,
  stopReaches,
} from "@concordia/client-runtime/computer-activity";
import { scopeThreadRef } from "@concordia/client-runtime/environment";
import { threadRuntimeIsActive } from "@concordia/client-runtime/state/shell";
import type {
  ComputerActivity,
  ComputerActivityChat,
  ComputerActivityUse,
  EnvironmentId,
  HostPressureLevel,
} from "@concordia/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { type ReactNode, useId, useState } from "react";

import { formatFixed } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { activityComputersAtom } from "../../state/computerActivity";
import { useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { environmentHostPressureAtom } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useForceStopThread } from "../chat/useForceStopThread";
import { InlineButton } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";

const SHOWN_CHATS = 5;

type Shares = Readonly<Record<ActivityMeasure, ReturnType<typeof shareComputer>>>;
type Use = Pick<ComputerActivityUse, "cpuShare" | "memoryBytes">;

const chatKey = (chat: ComputerActivityChat) => chat.threadId ?? `shared:${chat.agent}`;

/** What the computer is busy with. It asks only while it is mounted. */
export function ComputerActivityPanel(props: {
  readonly environmentId: EnvironmentId | null;
  readonly onLeave: () => void;
}) {
  const gt = useGT();
  const computers = useAtomValue(activityComputersAtom);
  const [chosen, setChosen] = useState(props.environmentId);
  const computer =
    computers.find(({ environmentId }) => environmentId === chosen) ?? computers[0] ?? null;
  if (computer === null) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>This connection cannot see what the computer is busy with.</T>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {computers.length > 1 ? (
        <div
          role="group"
          aria-label={gt`Computer`}
          className="flex flex-wrap gap-x-3 gap-y-1 text-xs"
        >
          {computers.map(({ environmentId, label }) => (
            <InlineButton
              key={environmentId}
              tone={environmentId === computer.environmentId ? "default" : "muted"}
              aria-pressed={environmentId === computer.environmentId}
              onClick={() => setChosen(environmentId)}
            >
              {label}
            </InlineButton>
          ))}
        </div>
      ) : null}
      <Activity
        key={computer.environmentId}
        environmentId={computer.environmentId}
        onLeave={props.onLeave}
      />
    </div>
  );
}

const NOTHING = { cpuShare: 0, memoryBytes: 0 };

const LEVEL_CLASS = {
  none: undefined,
  elevated: "text-warning-foreground",
  severe: "text-error-foreground",
} satisfies Record<HostPressureLevel, string | undefined>;

const gigabytes = (steps: number) => formatFixed(steps / 10, 1);

/** What a row shows for its steps, see `shareComputer`. */
function formatAmount(measure: ActivityMeasure, steps: number, use: Use = NOTHING): string {
  if (measure === "cpu") return steps === 0 && use.cpuShare > 0 ? "<1%" : `${steps}%`;
  return steps === 0 && use.memoryBytes > 0 ? `<${gigabytes(1)} GB` : `${gigabytes(steps)} GB`;
}

function Activity(props: { readonly environmentId: EnvironmentId; readonly onLeave: () => void }) {
  const { environmentId } = props;
  const m = useMessages();
  const forceStop = useForceStopThread(environmentId);
  const environment = useServerConfigs().get(environmentId)?.environment;
  const os = environment?.platform.os ?? "unknown";
  const servesFileSearch = environment?.capabilities.fileSearchRules === true;
  const [showAll, setShowAll] = useState(false);
  const [placed, setPlaced] = useState<ReadonlyArray<ComputerActivityChat>>([]);
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.computerActivity({ environmentId, input: {} }),
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (all) => all.get(environmentId));
  // Chats keep the place they had when the list opened, also once they ended. If they moved with
  // each reading, a click on Stop could land on another one.
  const places = new Set(placed.map(chatKey));
  const added = (data?.chats ?? []).filter((chat) => !places.has(chatKey(chat)));
  if (added.length > 0) setPlaced([...placed, ...added]);
  if (data === null) {
    return error === null ? (
      <div className="flex justify-center py-4">
        <Spinner className="size-4" />
      </div>
    ) : (
      <p className="text-xs text-muted-foreground">{error}</p>
    );
  }
  const { resources } = data;
  const shares: Shares = { cpu: shareComputer(data, "cpu"), memory: shareComputer(data, "memory") };
  const strained = data.available ? moreStrained(data, pressure) : null;
  const now = new Map(data.chats.map((chat) => [chatKey(chat), chat]));
  const chats = placed.map(
    (chat) =>
      now.get(chatKey(chat)) ?? {
        ...chat,
        ...NOTHING,
        agent: null,
        terminal: false,
        activities: [],
      },
  );
  const programs = data.others.filter(
    (program) => shares.cpu.programSteps(program) + shares.memory.programSteps(program) > 0,
  );
  const small = {
    cpu: shares.cpu.smallPrograms,
    memory: shares.memory.smallPrograms,
  };
  return (
    <>
      <div className="flex flex-col gap-1 text-xs tabular-nums">
        {resources.cpuUtilization === null ? null : (
          <p className={LEVEL_CLASS[computerStrain(data, "cpu", pressure)]}>
            <T>
              Processor: <Var>{shares.cpu.total}</Var>%
            </T>
          </p>
        )}
        <p className={LEVEL_CLASS[computerStrain(data, "memory", pressure)]}>
          <T>
            Memory: <Var>{gigabytes(shares.memory.total)}</Var> of{" "}
            <Var>{formatFixed(resources.totalMemoryBytes / 1024 ** 3, 1)}</Var> GB used
          </T>
        </p>
        {strained === null ? null : (
          <BiggestUser
            data={data}
            measure={strained}
            share={shares[strained]}
            environmentId={environmentId}
          />
        )}
      </div>
      {data.available ? (
        <>
          <Section
            title={<T>Chats</T>}
            cpu={shares.cpu.groups.chats}
            memory={shares.memory.groups.chats}
          >
            {chats.length === 0 ? (
              <li className="text-xs text-muted-foreground">
                <T>No chat runs anything right now.</T>
              </li>
            ) : (
              (showAll ? chats : chats.slice(0, SHOWN_CHATS)).map((chat) => (
                <ChatRow
                  key={chatKey(chat)}
                  chat={chat}
                  shares={shares}
                  environmentId={environmentId}
                  forceStop={forceStop}
                  onLeave={props.onLeave}
                />
              ))
            )}
            {chats.length > SHOWN_CHATS ? (
              <li className="text-xs">
                <InlineButton tone="muted" onClick={() => setShowAll(!showAll)}>
                  {showAll ? (
                    <T>Show fewer</T>
                  ) : (
                    <T>
                      Show all <Var>{chats.length}</Var> chats
                    </T>
                  )}
                </InlineButton>
              </li>
            ) : null}
          </Section>
          <Section
            title={<T>Concordia itself</T>}
            cpu={shares.cpu.groups.concordia}
            memory={shares.memory.groups.concordia}
          />
          <Section
            title={<T>Other programs</T>}
            note={<T>Concordia did not start these and cannot stop them.</T>}
            cpu={shares.cpu.groups.others}
            memory={shares.memory.groups.others}
          >
            {programs.map((program) => (
              <li key={program.name ?? ""}>
                <UseLine
                  cpu={formatAmount("cpu", shares.cpu.programSteps(program), program)}
                  memory={formatAmount("memory", shares.memory.programSteps(program), program)}
                >
                  {m(programTitle(program.name, os))}
                </UseLine>
                {program.name?.toLowerCase() === "searchindexer" && servesFileSearch ? (
                  <KeepProjectsOut environmentId={environmentId} onLeave={props.onLeave} />
                ) : null}
              </li>
            ))}
            {small.cpu + small.memory > 0 ? (
              <li>
                <UseLine
                  cpu={formatAmount("cpu", small.cpu)}
                  memory={formatAmount("memory", small.memory)}
                >
                  <T>Small and short-lived programs</T>
                </UseLine>
              </li>
            ) : null}
          </Section>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          <T>Concordia cannot see the single programs on this computer.</T>
        </p>
      )}
    </>
  );
}

function useChatTitle(environmentId: EnvironmentId, chat: ComputerActivityChat) {
  const gt = useGT();
  const m = useMessages();
  const { threadId } = chat;
  const threadRef = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const thread = useQuietThreadShell(threadRef);
  const title = thread?.title ?? (threadId === null ? m(sharedAgentTitle(chat.agent)) : gt`A chat`);
  return { threadRef, thread, title };
}

function ChatTitle(props: {
  readonly environmentId: EnvironmentId;
  readonly chat: ComputerActivityChat;
}) {
  return useChatTitle(props.environmentId, props.chat).title;
}

/** Names what takes the most of what runs short: one thing, or all of a kind when none stands out. */
function BiggestUser(props: {
  readonly data: ComputerActivity;
  readonly measure: ActivityMeasure;
  readonly share: Shares[ActivityMeasure];
  readonly environmentId: EnvironmentId;
}) {
  const { data, measure, share, environmentId } = props;
  const m = useMessages();
  const os = useServerConfigs().get(environmentId)?.environment.platform.os ?? "unknown";
  const [biggest] = [
    ...data.chats.map((chat) => ({
      steps: share.chatSteps(chat),
      name: <ChatTitle environmentId={environmentId} chat={chat} />,
    })),
    { steps: share.groups.concordia, name: "Concordia" },
    ...data.others.map((program) => ({
      steps: share.programSteps(program),
      name: m(programTitle(program.name, os)),
    })),
  ].toSorted((left, right) => right.steps - left.steps);
  if (biggest === undefined || biggest.steps === 0) return null;
  const amount = formatAmount(measure, biggest.steps);
  const { others, chats } = share.groups;
  return (
    <p className="wrap-anywhere">
      {biggest.steps * 4 >= share.total ? (
        <T>
          Mostly <Var>{biggest.name}</Var>, <Var>{amount}</Var>
        </T>
      ) : others * 2 > share.total ? (
        <T>
          Mostly other programs, <Var>{formatAmount(measure, others)}</Var>
        </T>
      ) : chats * 2 > share.total ? (
        <T>
          Mostly your chats, <Var>{formatAmount(measure, chats)}</Var>
        </T>
      ) : (
        <T>
          Biggest user: <Var>{biggest.name}</Var>, <Var>{amount}</Var>
        </T>
      )}
    </p>
  );
}

function Section(props: {
  readonly title: ReactNode;
  readonly note?: ReactNode;
  readonly cpu: number;
  readonly memory: number;
  readonly children?: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1.5 border-t border-border/60 pt-2">
      <UseLine
        total
        cpu={formatAmount("cpu", props.cpu)}
        memory={formatAmount("memory", props.memory)}
      >
        <h3 id={id} className="inline font-medium">
          {props.title}
        </h3>
      </UseLine>
      {props.note === undefined ? null : (
        <p className="-mt-1 text-2xs text-muted-foreground">{props.note}</p>
      )}
      {props.children === undefined ? null : (
        <ul className="flex flex-col gap-1.5">{props.children}</ul>
      )}
    </section>
  );
}

/** A name with its processor and memory, in columns that line up across all rows. */
function UseLine(props: {
  readonly cpu: string;
  readonly memory: string;
  /** The sum of the rows below it. */
  readonly total?: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const amount = cn("text-end tabular-nums", props.total ? "font-medium" : "text-muted-foreground");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_2.5rem_4rem] items-baseline gap-x-2 text-xs">
      <span className="truncate">{props.children}</span>
      <span className={amount}>
        <span className="sr-only">{gt({ context: "of the computer" })`Processor`} </span>
        {props.cpu}
      </span>
      <span className={amount}>
        <span className="sr-only">{gt({ context: "of the computer" })`Memory`} </span>
        {props.memory}
      </span>
    </div>
  );
}

/** The way to the setting, while Windows still searches one of the projects. */
function KeepProjectsOut(props: {
  readonly environmentId: EnvironmentId;
  readonly onLeave: () => void;
}) {
  const { environmentId } = props;
  const navigate = useNavigate();
  const { data } = useEnvironmentQuery(serverEnvironment.fileSearch({ environmentId, input: {} }));
  if (data?.projects.some(({ searched }) => searched) !== true) return null;
  return (
    <span className="block">
      <InlineButton
        tone="muted"
        onClick={() => {
          props.onLeave();
          void navigate({
            to: "/settings/code",
            search: { machine: environmentId },
            hash: "keep-out-of-file-search",
          });
        }}
      >
        <T>Keep your projects out of it</T>
      </InlineButton>
    </span>
  );
}

function ChatRow(props: {
  readonly chat: ComputerActivityChat;
  readonly shares: Shares;
  readonly environmentId: EnvironmentId;
  readonly forceStop: ReturnType<typeof useForceStopThread>;
  readonly onLeave: () => void;
}) {
  const { chat, shares, forceStop } = props;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { threadId } = chat;
  const { threadRef, thread, title } = useChatTitle(props.environmentId, chat);
  const state: ChatState =
    thread === null
      ? "idle"
      : thread.hasPendingApprovals || thread.hasPendingUserInput
        ? "waiting"
        : threadRuntimeIsActive(thread.runtime)
          ? "working"
          : "idle";
  const canStop = forceStop.canForceStop && stopReaches(chat, state);
  const ended = chat.agent === null && !chat.terminal && chat.memoryBytes === 0 && !canStop;
  const doing = ended
    ? gt({ context: "nothing of a chat runs any more" })`Ended`
    : chat.activities.length > 0
      ? chat.activities.map((activity) => m(ACTIVITY_LABELS[activity])).join(" · ")
      : m(chatStateLabel(state, chat));
  const effect = m(stopEffect(chat, state, canStop));
  const stop =
    canStop && threadId !== null ? (
      <InlineButton
        tone="destructive"
        touchTarget="padded"
        aria-label={gt`Stop ${{ title }}`}
        aria-description={effect}
        disabled={forceStop.stoppingThreadId !== null}
        onClick={() => void forceStop.forceStopThread(threadId)}
      >
        {forceStop.stoppingThreadId === threadId ? (
          <T>Stopping...</T>
        ) : (
          <T context="button, stops the agent">Stop</T>
        )}
      </InlineButton>
    ) : null;
  return (
    <li className="not-first:mt-1">
      <UseLine
        cpu={formatAmount("cpu", shares.cpu.chatSteps(chat), chat)}
        memory={formatAmount("memory", shares.memory.chatSteps(chat), chat)}
      >
        {threadRef === null || thread === null ? (
          title
        ) : (
          <InlineButton
            aria-label={gt`Open ${{ title }}`}
            onClick={() => {
              props.onLeave();
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(threadRef),
              });
            }}
          >
            {title}
          </InlineButton>
        )}
      </UseLine>
      <div className="mt-0.5 flex items-start gap-3 text-2xs text-muted-foreground">
        <div className="min-w-0 flex-1">
          <p>{doing}</p>
          {ended || canStop ? null : <p>{effect}</p>}
        </div>
        {stop === null ? null : <SharedTooltipTrigger render={stop} label={effect} side="left" />}
      </div>
    </li>
  );
}
