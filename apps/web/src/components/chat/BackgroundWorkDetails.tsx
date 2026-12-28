import { scopeThreadRef } from "@concordia/client-runtime/environment";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import type { CommandOutputView } from "@concordia/client-runtime/state/command-output";
import { commandDisplayText } from "@concordia/client-runtime/work-log/command-label";
import { formatSubagentDisplayTitle } from "@concordia/client-runtime/state/subagent-display";
import {
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type ThreadId,
  type TurnItemId,
} from "@concordia/contracts";
import {
  backgroundWorkHoldsCompletion,
  isPullRequestWatchTask,
} from "@concordia/shared/orchestrationV2PendingBackgroundWork";
import { terminalOutputPlainText } from "@concordia/shared/terminalOutput";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages, Var } from "gt-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { cloudAgentsOfWait, isWaitingCommand, type CloudAgentEntry } from "../../state/cloudAgents";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useChildThreadInputs, useQuietThreadShell, useThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { RelativeTime } from "../RelativeTime";
import { InlineButton } from "../ui/button";
import { AgentElapsed } from "./AgentElapsed";
import { ChatCloudAgents } from "./ChatCloudAgents";
import { CommandOutputPanel, useCommandOutputStreaming } from "./CommandOutputPanel";
import { ShellCommandBlock } from "./ShellCommandBlock";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { useThreadNowDisclosure } from "./ThreadNow";
import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import { SubagentTurnItemLink } from "./V2LifecycleRow";
import { WatchedPullRequests } from "./WatchedPullRequests";

interface BackgroundWorkCommonProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly turnItems: ThreadStructure["turnItems"];
  /** The single task's text as the line shows it; without it, Details is always offered. */
  readonly lineLabel: string | undefined;
  readonly cloudAgents?: ReadonlyArray<CloudAgentEntry> | undefined;
}

export interface BackgroundWorkDetailsProps extends BackgroundWorkCommonProps {
  readonly onOpenThread: ComponentProps<typeof SubagentTurnItemLink>["onOpenThread"];
  /** Stops the work that is not in the cloud, where the line itself does not offer it. */
  readonly stop?: ReactNode;
}

function buildBackgroundSections(
  tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
  turnItems: ThreadStructure["turnItems"],
  streamsOutput: boolean,
  lineLabel: string | undefined,
  gt: ReturnType<typeof useGT>,
) {
  const kindLabel = (kind: string) => {
    switch (kind) {
      case "subagent":
        return gt({ context: "kind of background work" })`subagent`;
      case "command":
        return gt({ context: "kind of background work" })`command`;
      case "monitor":
        return gt({ context: "kind of background work" })`monitor`;
      case "background_task":
        return gt({ context: "kind of background work" })`background task`;
      default:
        return kind.replaceAll("_", " ");
    }
  };
  return tasks
    .filter((task) => !isPullRequestWatchTask(task))
    .map((task) => {
      const itemKey = task.nativeItemId ?? task.taskId;
      const item = turnItems.findLast((candidate) =>
        task.itemId === undefined
          ? candidate.id === itemKey ||
            candidate.nativeItemRef?.nativeId === itemKey ||
            (task.kind === "subagent" &&
              candidate.type === "subagent" &&
              candidate.subagentId === task.taskId)
          : candidate.id === task.itemId,
      );
      const command = task.command ?? (item?.type === "command_execution" ? item.input : undefined);
      const description = task.description?.trim();
      const describedApart = !!description && description !== command?.trim();
      const title = describedApart
        ? description
        : command
          ? gt({ context: "title of a background shell command" })`Command`
          : kindLabel(task.kind);
      const outputItemId =
        streamsOutput && item?.type === "command_execution" && item.status === "running"
          ? item.id
          : undefined;
      const agent = task.kind === "subagent" && item?.type === "subagent" ? item : undefined;
      const childThreadId =
        task.kind === "subagent" ? (task.childThreadId ?? agent?.childThreadId) : undefined;
      const addsToLine =
        (describedApart && description !== lineLabel) ||
        (!!command && command.trim() !== lineLabel) ||
        !!childThreadId ||
        !!agent;
      return {
        task,
        item,
        command,
        title,
        outputItemId,
        childThreadId,
        agent,
        addsToLine,
      };
    });
}

function BackgroundWorkBranchRow({
  isLast,
  underHeading,
  children,
}: {
  readonly isLast: boolean;
  /** A heading stands between the line and this row, so no branch can reach it. */
  readonly underHeading: boolean;
  readonly children: React.ReactNode;
}) {
  if (underHeading) return <div className="ps-9.5">{children}</div>;
  return (
    <div className="relative ps-6">
      {/* One opacity group so the spine and rounded branch never double-darken where they meet. */}
      <span
        aria-hidden
        className="pointer-events-none absolute start-2.5 -top-px bottom-0 w-3 text-muted-foreground opacity-45"
      >
        {isLast ? null : <span className="absolute inset-y-0 start-0 w-px bg-current" />}
        <span className="absolute start-0 top-0 h-3 w-full rounded-es-md border-s border-b border-current" />
      </span>
      {children}
    </div>
  );
}

function PendingSubagentRow({
  environmentId,
  childThreadId,
  title,
  action,
  onOpenThread,
}: {
  environmentId: EnvironmentId;
  childThreadId: ThreadId | null | undefined;
  title: string;
  action: React.ReactNode;
  onOpenThread: ComponentProps<typeof SubagentTurnItemLink>["onOpenThread"];
}) {
  const m = useMessages();
  const trigger = useSideThreadTrigger();
  const child = useQuietThreadShell(
    childThreadId ? scopeThreadRef(environmentId, childThreadId) : null,
  )?.source;
  const status = child?.activityRunStatus ?? child?.status ?? null;
  return (
    <ThreadDetailsControl
      part="backgroundAgent"
      {...(childThreadId
        ? trigger((intent) => {
            onOpenThread(childThreadId, undefined, intent);
          })
        : { render: <div /> })}
    >
      <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground transition-colors group-hover/subagent:text-foreground">
        {formatSubagentDisplayTitle(title)}
      </span>
      {action ?? (
        <span className="shrink-0 text-xs font-normal text-muted-foreground/70">
          {threadRelationshipStatusLabel(status, m)}
        </span>
      )}
    </ThreadDetailsControl>
  );
}

/** What a subagent is at: its last words, how long ago that was, and the commands it waits for. */
function SubagentNow({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const shell = useThreadShell(scopeThreadRef(environmentId, threadId))?.source;
  if (!shell) return null;
  const message = shell.latestVisibleMessage;
  const said = message?.role === "assistant" ? message.text.replace(/\s+/gu, " ").trim() : "";
  const commands = (shell.pendingBackgroundTasks ?? []).flatMap(
    (task) => task.description?.trim() || (task.command && commandDisplayText(task.command)) || [],
  );
  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-1.5 text-xs text-muted-foreground/75">
      {said && message ? (
        <p className="line-clamp-2 wrap-anywhere" dir={textDirection(said)}>
          <span className="tabular-nums">
            <RelativeTime timestamp={DateTime.formatIso(message.updatedAt)} />
          </span>
          {": "}
          {said}
        </p>
      ) : (
        <p>
          <T>It has not written anything yet.</T>
        </p>
      )}
      {commands.length > 0 ? (
        <p className="truncate">
          <T>
            Waits for: <Var>{commands.join(", ")}</Var>
          </T>
        </p>
      ) : null}
    </div>
  );
}

function lastPrintedLine(output: string): string {
  return (
    terminalOutputPlainText(output)
      .split("\n")
      .findLast((line) => line.trim() !== "")
      ?.trim() ?? ""
  );
}

/** Its own component, so that only a shown line keeps the output's stream open. */
function LastPrintedLine(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
}) {
  const { data } = useEnvironmentQuery<CommandOutputView, unknown>(
    orchestrationEnvironment.v2.commandOutput({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, itemId: props.itemId },
    }),
  );
  if (data === null) return null;
  const line = lastPrintedLine(data.output.text);
  if (line === "") {
    return (
      <p>
        <T>It has not printed anything yet.</T>
      </p>
    );
  }
  return (
    <p className="flex items-baseline gap-2">
      <span className="line-clamp-2 min-w-0 font-mono wrap-anywhere" dir={textDirection(line)}>
        {line}
      </span>
      {data.printedAt ? (
        <span className="shrink-0 whitespace-nowrap tabular-nums">
          <RelativeTime timestamp={data.printedAt} />
        </span>
      ) : null}
    </p>
  );
}

/** A command or other task on the chat's computer: what it is for, its last line, its time. */
function LocalWork(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly command: string | undefined;
  readonly outputItemId: TurnItemId | undefined;
  readonly waits: boolean;
  readonly timing: ComponentProps<typeof AgentElapsed>["agent"] | null;
  /** The one cloud agent that it can be waiting for. */
  readonly cloudAgentId: string | undefined;
  readonly compact: boolean;
}) {
  const [showsCommand, setShowsCommand] = useState(false);
  const commandId = useId();
  const { outputItemId } = props;
  return (
    <div className="flex flex-col gap-0.5 px-1.5 py-1 text-xs text-muted-foreground">
      <p className="text-foreground wrap-anywhere" dir={textDirection(props.title)}>
        {props.title}
      </p>
      {outputItemId && !showsCommand ? (
        <LastPrintedLine
          environmentId={props.environmentId}
          threadId={props.threadId}
          itemId={outputItemId}
        />
      ) : null}
      <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span>
          {props.timing ? (
            <T>
              Running for{" "}
              <Var>
                <AgentElapsed agent={props.timing} />
              </Var>
            </T>
          ) : props.waits ? (
            <T context="status of background work">Waiting</T>
          ) : (
            <T context="status of background work">Running</T>
          )}
        </span>
        {props.cloudAgentId === undefined ? null : (
          <InlineButton render={<Link to="/cloud-agents" search={{ agent: props.cloudAgentId }} />}>
            <T>Open cloud agent</T>
          </InlineButton>
        )}
        {props.command || outputItemId ? (
          <InlineButton
            tone="muted"
            aria-expanded={showsCommand}
            aria-controls={commandId}
            onClick={() => setShowsCommand(!showsCommand)}
          >
            {showsCommand ? <T>Hide command</T> : <T>Show command</T>}
          </InlineButton>
        ) : null}
      </p>
      {showsCommand ? (
        <div id={commandId} className="pt-1">
          <ShellCommandBlock command={props.command}>
            {outputItemId ? (
              <CommandOutputPanel
                environmentId={props.environmentId}
                threadId={props.threadId}
                itemId={outputItemId}
                resizable={props.compact ? "compact" : "full"}
              />
            ) : null}
          </ShellCommandBlock>
        </div>
      ) : null}
    </div>
  );
}

export function BackgroundWorkDetailsTrigger(props: BackgroundWorkCommonProps) {
  const gt = useGT();
  const { open, setOpen, panelId } = useThreadNowDisclosure();
  const streamsOutput = useCommandOutputStreaming(props.environmentId);
  const sections = buildBackgroundSections(
    props.tasks,
    props.turnItems,
    streamsOutput,
    props.lineLabel,
    gt,
  );
  const [only] = props.tasks.length === 1 ? sections : [];
  const [outputSeenFor, setOutputSeenFor] = useState<TurnItemId | null>(null);
  // Only the output says whether a running command has printed anything, so watch it until the
  // first text arrives, then stop. A silent command sends nothing after the first frame.
  const probedItemId =
    !open && only && !only.addsToLine && only.outputItemId !== outputSeenFor
      ? only.outputItemId
      : undefined;
  const probe = useEnvironmentQuery<CommandOutputView, unknown>(
    only && probedItemId
      ? orchestrationEnvironment.v2.commandOutput({
          environmentId: props.environmentId,
          input: {
            threadId: only.task.sourceThreadId ?? only.item?.threadId ?? props.threadId,
            itemId: probedItemId,
          },
        })
      : null,
  );
  if (probedItemId && probe.data && probe.data.output.text.length > 0) {
    setOutputSeenFor(probedItemId);
  }
  const repeatsLine =
    !props.cloudAgents?.length &&
    !!only &&
    !only.addsToLine &&
    (!only.outputItemId || only.outputItemId !== outputSeenFor);
  return (
    <InlineButton
      aria-expanded={open}
      aria-controls={panelId}
      // Expanding details that only repeat the line is noise, unless the line is cut off or already open.
      className={!open && repeatsLine ? "hidden in-data-text-cut-off:inline-flex" : undefined}
      onClick={() => setOpen(!open)}
    >
      {open ? <T>Hide</T> : <T>Details</T>}
    </InlineButton>
  );
}

function BackgroundWorkDetailsContent(
  props: BackgroundWorkDetailsProps & { readonly panelId: string },
) {
  const gt = useGT();
  const subagentsId = useId();
  const streamsOutput = useCommandOutputStreaming(props.environmentId);
  const parentRef = scopeThreadRef(props.environmentId, props.threadId);
  const requests = useChildThreadInputs(parentRef);
  const watches = props.tasks.filter(isPullRequestWatchTask);
  const sections = buildBackgroundSections(
    props.tasks,
    props.turnItems,
    streamsOutput,
    props.lineLabel,
    gt,
  );
  const agents = sections
    .filter((row) => row.task.kind === "subagent")
    .map((row) => {
      const remote = row.agent?.remoteChild;
      const request = requests.find(
        (child) =>
          child.environmentId === (remote?.environmentId ?? props.environmentId) &&
          child.id === (remote?.threadId ?? row.childThreadId),
      );
      const action = request ? (
        <span className="text-info-foreground group-hover/subagent:underline underline-offset-2">
          {request.hasPendingApprovals ? <T>Open approval</T> : <T>Open question</T>}
        </span>
      ) : null;
      return { ...row, action };
    })
    .sort((a, b) => Number(!!b.action) - Number(!!a.action));
  const other = sections.filter((row) => row.task.kind !== "subagent");
  const cloudAgents = props.cloudAgents ?? [];
  const waits = other
    .filter(({ task }) => isWaitingCommand(task))
    .map(({ task }) => {
      const ids = cloudAgentsOfWait(cloudAgents, task).map(({ id }) => id);
      return { taskId: task.taskId, ids, key: ids.join() };
    });
  const underCommands = new Set(waits.flatMap(({ ids }) => ids));
  const besideCommands = new Set(
    cloudAgents.map(({ id }) => id).filter((id) => !underCommands.has(id)),
  );
  const underHeading = props.stop !== undefined;
  const showSubagentsHeading = other.length > 0 || watches.length > 0;
  return (
    <div
      id={props.panelId}
      role="region"
      aria-label={gt`Background work`}
      className="grid grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity] duration-200 ease-out starting:grid-rows-[0fr] starting:opacity-0 motion-reduce:transition-none"
    >
      <div className="min-h-0 overflow-hidden">
        <div className="relative mb-1.5 max-h-96 overflow-y-auto pe-0.5 [&>section:not(:first-child)]:pt-1">
          {besideCommands.size > 0 ? (
            <ChatCloudAgents chat={parentRef} agents={cloudAgents} shown={besideCommands} />
          ) : null}
          {props.stop && props.tasks.length > 0 ? (
            <div className="flex min-h-6 items-center justify-between gap-2 ps-5.5 pe-1.5 pt-1 text-xs text-muted-foreground">
              <span className="font-medium">
                <T>On the chat's computer</T>
              </span>
              {props.stop}
            </div>
          ) : null}
          {agents.length > 0 ? (
            <section aria-labelledby={subagentsId}>
              <h3
                id={subagentsId}
                className={cn(
                  "flex min-h-5 items-center ps-6 text-xs font-medium text-muted-foreground/75",
                  !showSubagentsHeading && "sr-only",
                )}
              >
                {gt`Subagents`}
              </h3>
              {agents.map(({ task, agent, title, childThreadId, action }, index) => {
                const isLast =
                  index === agents.length - 1 && other.length === 0 && watches.length === 0;
                const row = !agent ? (
                  <PendingSubagentRow
                    environmentId={props.environmentId}
                    childThreadId={childThreadId}
                    title={title}
                    action={action}
                    onOpenThread={props.onOpenThread}
                  />
                ) : (
                  <SubagentTurnItemLink
                    parentRef={parentRef}
                    item={agent}
                    onOpenThread={props.onOpenThread}
                    background={{
                      action,
                      fallbackTitle: title,
                      childThreadId,
                    }}
                  />
                );
                return (
                  <BackgroundWorkBranchRow
                    key={task.taskId}
                    isLast={isLast}
                    underHeading={underHeading}
                  >
                    {row}
                    {childThreadId ? (
                      <SubagentNow environmentId={props.environmentId} threadId={childThreadId} />
                    ) : null}
                  </BackgroundWorkBranchRow>
                );
              })}
            </section>
          ) : null}
          {other.length > 0 ? (
            <section
              aria-label={
                other.every((row) => row.task.kind === "command") ? gt`Commands` : gt`Tasks`
              }
            >
              {other.map(({ task, title, command, outputItemId, item }, index) => {
                const wait = waits.find(({ taskId }) => taskId === task.taskId);
                // Commands that wait for the same agents share one list, under the last of them.
                const listsAgents =
                  wait !== undefined &&
                  wait.ids.length > 0 &&
                  waits.findLast(({ key }) => key === wait.key) === wait;
                return (
                  <BackgroundWorkBranchRow
                    key={task.taskId}
                    isLast={index === other.length - 1 && watches.length === 0}
                    underHeading={underHeading}
                  >
                    <LocalWork
                      environmentId={props.environmentId}
                      threadId={task.sourceThreadId ?? item?.threadId ?? props.threadId}
                      title={title}
                      command={command && commandDisplayText(command)}
                      outputItemId={outputItemId}
                      waits={
                        item ? item.status === "waiting" : backgroundWorkHoldsCompletion([task])
                      }
                      timing={
                        item?.startedAt
                          ? {
                              // It is still listed as pending, also where the call that started it ended.
                              status: "running",
                              startedAt: DateTime.formatIso(item.startedAt),
                              completedAt: null,
                            }
                          : null
                      }
                      cloudAgentId={wait?.ids.length === 1 ? wait.ids[0] : undefined}
                      compact={props.tasks.length > 1}
                    />
                    {listsAgents ? (
                      <ChatCloudAgents
                        chat={parentRef}
                        agents={cloudAgents}
                        shown={new Set(wait.ids)}
                      />
                    ) : null}
                  </BackgroundWorkBranchRow>
                );
              })}
            </section>
          ) : null}
          {watches.length > 0 ? (
            <div className="ps-6">
              <WatchedPullRequests threadRef={parentRef} tasks={watches} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function BackgroundWorkDetailsPanel(props: BackgroundWorkDetailsProps) {
  const { open, panelId } = useThreadNowDisclosure();
  if (!open) return null;
  return <BackgroundWorkDetailsContent {...props} panelId={panelId} />;
}
