import {
  mergeSkillUses,
  resolveTurnSkillUses,
  type TurnSkillUse,
} from "@concordia/client-runtime/skillUses";
import { getProviderClient } from "@concordia/client-runtime/provider-clients";
import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import { isCompleteTurnItemRow } from "@concordia/client-runtime/state/threads";
import type { RunId, ScopedThreadRef, ServerProvider } from "@concordia/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import { createContext, use, useState, type KeyboardEvent, type ReactNode } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { getClientSettings } from "~/hooks/useSettings";
import { openTimelineEntry, sideChatParentId } from "~/lib/assistantCitationNavigation";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQueryData } from "~/state/query";
import { readThreadShell } from "~/state/entities";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SkillCard, useSkillFile, useSkillMenu } from "./SkillCard";
import { SkillChipIcon } from "./SkillInlineText";

interface ThreadSkillUses {
  readonly uses: ReadonlyArray<TurnSkillUse>;
  /** Goes to where a skill was loaded, or to the subagent that loaded it. */
  readonly showInChat: (use: TurnSkillUse) => void;
  readonly threadRef: ScopedThreadRef | null;
  readonly skills: ReadonlyArray<ProviderMentionSkill>;
}

const NO_USES: ThreadSkillUses = { uses: [], showInChat: () => {}, threadRef: null, skills: [] };
const ThreadSkillUsesContext = createContext<ThreadSkillUses>(NO_USES);
const NO_RUNS: ReadonlyArray<never> = [];
const NO_RUNS_ATOM = Atom.make(NO_RUNS);

const threadRunsAtom = Atom.family((ref: ScopedThreadRef) =>
  Atom.make(
    (get) => get(environmentThreadDetails.quietThreadAtom(ref))?.projection.runs ?? NO_RUNS,
  ),
);

export const useThreadSkillUses = () => use(ThreadSkillUsesContext);

/** Says what the list can and cannot tell. */
export const SKILL_USES_NOTE = msg(
  "Lists only what was loaded at that point: a skill loaded earlier stays in the agent's memory, and a loaded skill may not have been followed.",
);

/** Follows which skills the chat used, from the rows it has and a short list for the others. */
export function ThreadSkillUsesProvider({
  threadRef,
  rows,
  skills,
  providers,
  instanceId,
  asksServer,
  children,
}: {
  /** Null for a draft, which has used none. */
  readonly threadRef: ScopedThreadRef | null;
  readonly rows: ThreadStructure["visibleTurnItems"];
  readonly skills: ReadonlyArray<ProviderMentionSkill>;
  readonly providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">>;
  /** The agent of turns whose own is not known. */
  readonly instanceId: string | null;
  /** Part of the history is not loaded, and the server can list the skills in it. */
  readonly asksServer: boolean;
  readonly children: ReactNode;
}) {
  const navigate = useNavigate();
  const loadHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });
  const runs = useAtomValue(threadRef === null ? NO_RUNS_ATOM : threadRunsAtom(threadRef));
  const listed = useEnvironmentQueryData(
    threadRef !== null && asksServer
      ? orchestrationEnvironment.threadSkillUses({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : null,
  );
  const instanceOfRun = new Map(runs.map((run) => [run.id, run.providerInstanceId]));
  const mentionsOf = (runId: RunId | null) => {
    const used = (runId === null ? undefined : instanceOfRun.get(runId)) ?? instanceId;
    return getProviderClient(providers.find((provider) => provider.instanceId === used)?.driver)
      ?.mentionedSkills;
  };
  const uses =
    threadRef === null
      ? NO_USES.uses
      : resolveTurnSkillUses({
          uses: mergeSkillUses(rows.filter(isCompleteTurnItemRow), listed?.uses ?? []),
          skills,
          mentionsOf,
        });

  const showInChat = useStableCallback(async (used: TurnSkillUse) => {
    if (threadRef === null) return;
    if (used.subagent !== undefined) {
      useRightPanelStore.getState().openThread(threadRef, used.threadId);
      return;
    }
    // Without its tool rows the chat has nothing nearer than the message of the turn.
    const message = runs.find((run) => run.id === used.runId)?.userMessageId;
    const hidden = getClientSettings().toolCallVisibility !== "showAll";
    const entryId = hidden && message !== undefined ? message : used.entryId;
    // The jump looks for rows; a finished turn's folded work is one row until it is loaded.
    if (!hidden && !rows.some(({ item }) => item.id === entryId)) {
      const folded = rows.flatMap(({ item }) =>
        item.deferredWork !== undefined && item.runId === used.runId ? [item.id] : [],
      );
      for (const workAnchorId of folded) {
        await loadHistory({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, workAnchorId },
        });
      }
    }
    openTimelineEntry(navigate, threadRef, entryId, sideChatParentId(readThreadShell(threadRef)));
  });

  // Rows change with every tool call, but the list seldom does, and every fold reads it.
  const key = JSON.stringify(uses);
  const [value, setValue] = useState({ key, uses });
  if (value.key !== key) setValue({ key, uses });
  const context: ThreadSkillUses = {
    uses: value.uses,
    showInChat: (used) => void showInChat(used),
    threadRef,
    skills,
  };
  return <ThreadSkillUsesContext value={context}>{children}</ThreadSkillUsesContext>;
}

/** What the name of a used skill does and shows, wherever a chat lists it. */
export function useUsedSkill(
  used: TurnSkillUse,
  note?: ReactNode,
  /** False in the row that the jump goes to. */
  jumps = true,
) {
  const { threadRef, skills, showInChat } = useThreadSkillUses();
  const skill = skills.find(({ name }) => name === used.name) ?? { name: used.name };
  const file = useSkillFile(threadRef, skill, used.path);
  const show = jumps ? () => showInChat(used) : undefined;
  const menu = useSkillMenu(file, show);
  return {
    file,
    menu,
    control: { ...menu, onClick: file?.open ?? show },
    card: <SkillCard skill={skill} file={file} note={note} onShowInChat={show} />,
  };
}

const SHOWN_SKILLS = 3;
const nameClassName =
  "max-w-full cursor-pointer truncate rounded-sm hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

function TurnSkill({ used }: { readonly used: TurnSkillUse }) {
  const gt = useGT();
  const { control, card } = useUsedSkill(used);
  return (
    <SharedTooltipTrigger
      render={<button type="button" className={nameClassName} {...control} />}
      label={card}
    >
      {used.how === "read" ? gt`${{ name: used.name }} (read)` : used.name}
    </SharedTooltipTrigger>
  );
}

/** Names the skills of a turn beside how long it worked. Shows nothing when there were none. */
export function TurnSkills({ runIds }: { readonly runIds: ReadonlyArray<RunId | null> }) {
  const gt = useGT();
  const m = useMessages();
  const { uses } = useThreadSkillUses();
  const [showsAll, setShowsAll] = useState(false);
  const own = uses.filter((used) => used.subagent === undefined && runIds.includes(used.runId));
  if (own.length === 0) return null;
  const shown = showsAll ? own : own.slice(0, SHOWN_SKILLS);
  const hidden = own.length - shown.length;
  return (
    <div
      data-turn-skills
      className="order-last flex min-w-0 basis-full flex-wrap items-baseline gap-x-1.5 px-1 text-sm leading-relaxed normal-nums text-muted-foreground @lg/turn:order-none @lg/turn:flex-1 @lg/turn:basis-0"
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="flex shrink-0 items-baseline gap-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70" />
          }
          tabIndex={0}
        >
          <span className="size-3.5 shrink-0 self-center">
            <SkillChipIcon />
          </span>
          {own.length === 1 ? <T>Skill:</T> : <T>Skills:</T>}
        </TooltipTrigger>
        <TooltipPopup side="top">{m(SKILL_USES_NOTE)}</TooltipPopup>
      </Tooltip>
      {shown.map((used, index) => (
        <span key={`${used.runId}:${used.name}`} className="flex min-w-0 max-w-full">
          <TurnSkill used={used} />
          {index < own.length - 1 ? "," : null}
        </span>
      ))}
      {hidden > 0 ? (
        <button
          type="button"
          className={cn(nameClassName, "shrink-0")}
          aria-label={gt`Show ${{ count: hidden }} more skills`}
          onClick={() => setShowsAll(true)}
        >
          {gt`+${{ count: hidden }} more`}
        </button>
      ) : null}
    </div>
  );
}

/** The label of a row that loaded a skill, whose name opens the skill. The rest opens the row. */
export function SkillRowLabel({
  entryId,
  label,
  onKeyDown,
}: {
  readonly entryId: string;
  readonly label: string;
  /** Keeps the keys of the name from the row. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const { uses } = useThreadSkillUses();
  const used = uses.find((entry) => entry.entryId === entryId);
  const at = used === undefined ? -1 : label.lastIndexOf(used.name);
  if (used === undefined || at < 0) return label;
  // A row that read the skill's file has its path there, which stays in one piece.
  const start = label.lastIndexOf(" ", at) + 1;
  const space = label.indexOf(" ", at + used.name.length);
  const end = space < 0 ? label.length : space;
  return (
    <>
      {label.slice(0, start)}
      <SkillRowName used={used} text={label.slice(start, end)} onKeyDown={onKeyDown} />
      {label.slice(end)}
    </>
  );
}

function SkillRowName({
  used,
  text,
  onKeyDown,
}: {
  readonly used: TurnSkillUse;
  readonly text: string;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const { file, menu, card } = useUsedSkill(used, undefined, false);
  if (file === undefined)
    return (
      <SharedTooltipTrigger render={<span />} label={card}>
        {text}
      </SharedTooltipTrigger>
    );
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          className={cn(nameClassName, "inline")}
          {...menu}
          onClick={(event) => {
            event.stopPropagation();
            file.open();
          }}
          onKeyDown={(event) => {
            menu.onKeyDown?.(event);
            onKeyDown(event);
          }}
        />
      }
      label={card}
    >
      {text}
    </SharedTooltipTrigger>
  );
}

/** Who asked for the skill a row loaded, next to the row's name. */
export function SkillAskedBy({ entryId }: { readonly entryId: string }) {
  const { uses } = useThreadSkillUses();
  const used = uses.find((entry) => entry.entryId === entryId);
  if (used === undefined) return null;
  return (
    <span className="shrink-0 ps-1 text-xs text-muted-foreground/80">
      {used.askedBy === "user" ? <T>You asked for it</T> : <T>Chosen by the agent</T>}
    </span>
  );
}

/** What an opened skill row shows: the file it came from, and what it was given. */
export function SkillCallDetails({
  threadRef,
  entryId,
  name,
  args,
  skills,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly entryId: string;
  readonly name: string;
  readonly args: string | undefined;
  readonly skills: ReadonlyArray<ProviderMentionSkill>;
}) {
  const { uses } = useThreadSkillUses();
  const file = useSkillFile(
    threadRef,
    skills.find((skill) => skill.name === name) ?? { name },
    uses.find((entry) => entry.entryId === entryId)?.path,
  );
  return (
    <div className="space-y-2 p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {file === undefined ? (
          <span className="text-muted-foreground">
            <T>The file of this skill is not available.</T>
          </span>
        ) : (
          <code className="min-w-0 flex-1 text-xs wrap-anywhere">{file.path}</code>
        )}
        {file ? (
          <Button variant="outline" size="xs" onClick={file.open}>
            <T>View instructions</T>
          </Button>
        ) : null}
      </div>
      {args ? (
        <div>
          <div className="text-xs text-muted-foreground">
            <T>Given to the skill</T>
          </div>
          <pre className="mt-1 max-h-60 overflow-auto font-mono text-xs whitespace-pre-wrap wrap-anywhere">
            {args}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
