import { useAtomValue } from "@effect/atom-react";
import {
  type FinishedChat,
  type FinishedShown,
  finishedWorkMarks,
} from "@concordia/client-runtime/state/finished-work";
import { AuthOrchestrationOperateScope, FINISHED_WORK_OPENING_LIMIT } from "@concordia/contracts";
import { fileBasename } from "@concordia/shared/path";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { CheckIcon, CircleCheckIcon, FilesIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { CAP_CENTERED } from "../../lib/capCentered";
import { cn } from "../../lib/utils";
import { useProject } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import {
  finishedWorkAtom,
  markFinishedWorkSeen,
  undoFinishedWorkMark,
  useLastFinishedWorkMark,
} from "../../state/finishedWork";
import { useEnvironmentScope } from "../../state/session";
import { BesideItemIcon } from "../beside/BesideChatIcon";
import { shownWorkLabel } from "../beside/besideChat.logic";
import { replyPoint } from "../chat/threadRecap.logic";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useOpenFinishedWork } from "./useOpenFinishedWork";

/** How long the list offers to take the last mark back. */
const UNDO_MS = 10 * 60_000;
/** Things of one chat that show before the rest is asked for. */
const SHOWN_AT_A_GLANCE = 4;
const FILES_NAMED = 2;

/** Finished work nobody looked at, below what waits for the user. */
export function FinishedWork({
  now,
  showMachine,
  onOpened,
}: {
  readonly now: number;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const gt = useGT();
  const headingId = useId();
  const chats = useAtomValue(finishedWorkAtom);
  const last = useLastFinishedWorkMark((state) => state.last);
  const canUndo = last !== null && now - last.at < UNDO_MS;
  if (chats.length === 0 && !canUndo) return null;
  return (
    <section aria-labelledby={headingId} className="border-t border-border/60 p-1">
      <div className="flex min-h-8 items-center gap-2 ps-2.5 pe-1">
        <h3 id={headingId} className="flex-1 truncate text-muted-foreground text-xs">
          {chats.length === 0 ? <T>Marked as seen</T> : <T>Finished, not looked at yet</T>}
        </h3>
        {canUndo ? (
          <Button size="xs" variant="ghost-muted" onClick={() => void undoFinishedWorkMark()}>
            {gt`Undo`}
          </Button>
        ) : null}
        {chats.length > 1 ? (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => void markFinishedWorkSeen(finishedWorkMarks(chats))}
          >
            {gt`Mark all as seen`}
          </Button>
        ) : null}
      </div>
      <ul className="flex flex-col gap-0.5">
        {chats.map((chat) => (
          <FinishedChatRow
            key={chat.key}
            chat={chat}
            showMachine={showMachine}
            onOpened={onOpened}
          />
        ))}
      </ul>
    </section>
  );
}

function FinishedChatRow({
  chat,
  showMachine,
  onOpened,
}: {
  readonly chat: FinishedChat;
  readonly showMachine: boolean;
  readonly onOpened: () => void;
}) {
  const gt = useGT();
  const { environmentId } = chat.ref;
  const project = useProject({ environmentId, projectId: chat.projectId });
  const machine = useEnvironment(environmentId);
  const offline = machine !== null && machine.connection.phase !== "connected";
  const finished = useRelativeTimeState(chat.finishedAt);
  const { openResult, openShown, openFiles } = useOpenFinishedWork();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? chat.shown : chat.shown.slice(0, SHOWN_AT_A_GLANCE);
  const more = chat.shown.length - shown.length;
  const opening = chat.result ? replyPoint(chat.result.opening, FINISHED_WORK_OPENING_LIMIT) : "";
  const mark = (part: Partial<Pick<FinishedChat, "result" | "shown" | "files">>) =>
    markFinishedWorkSeen(
      finishedWorkMarks([{ ref: chat.ref, result: null, shown: [], files: [], ...part }]),
    );
  return (
    <li data-finished-chat={chat.ref.threadId}>
      <Line
        environmentId={environmentId}
        onOpen={() => {
          onOpened();
          openResult(chat);
        }}
        onSeen={() => mark(chat)}
        seenLabel={gt`Mark chat as seen`}
        className="py-2"
        icon={
          <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        }
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <SharedTooltipTrigger
            render={
              <span dir="auto" className={cn("truncate text-foreground text-sm", CAP_CENTERED)} />
            }
            label={chat.title}
            side="bottom"
          >
            {chat.title}
          </SharedTooltipTrigger>
          {opening === "" ? null : (
            <span dir="auto" className="line-clamp-2 text-muted-foreground text-xs wrap-anywhere">
              {opening}
            </span>
          )}
          <span className="flex min-w-0 gap-1 text-muted-foreground/80 text-xs">
            {project === null ? null : (
              <span dir="auto" className="truncate">
                {project.title}
              </span>
            )}
            {showMachine && machine ? (
              <span className="max-w-1/3 shrink-0 truncate">{`· ${machine.label}`}</span>
            ) : null}
            {offline ? <span className="shrink-0">{gt`· offline`}</span> : null}
            {finished.status !== "relative" ? null : (
              <span className="shrink-0 tabular-nums">
                {"· "}
                <span className="sr-only">{gt`finished`} </span>
                {finished.value}
              </span>
            )}
          </span>
        </span>
      </Line>
      {shown.length === 0 && chat.files.length === 0 ? null : (
        <ul className="ps-6.5 pb-1">
          {shown.map((item) => (
            <li key={`${item.owner.environmentId}:${item.key}`}>
              <ShownLine
                item={item}
                onOpen={() => {
                  onOpened();
                  void openShown(chat, item);
                }}
                onSeen={() => mark({ shown: [item] })}
              />
            </li>
          ))}
          {more > 0 ? (
            <li>
              <button
                type="button"
                data-attention-open
                onClick={() => setShowAll(true)}
                className="w-full cursor-pointer rounded-md py-1 ps-8 pe-2.5 text-start text-muted-foreground text-xs outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                {gt`${plural(
                  { count: more },
                  { one: part`${{ count: more }} more`, other: part`${{ count: more }} more` },
                )}`}
              </button>
            </li>
          ) : null}
          {chat.files.length > 0 ? (
            <li>
              <FilesLine
                files={chat.files}
                onOpen={() => {
                  onOpened();
                  openFiles(chat.files);
                }}
                onSeen={() => mark({ files: chat.files })}
              />
            </li>
          ) : null}
        </ul>
      )}
    </li>
  );
}

function ShownLine({
  item,
  onOpen,
  onSeen,
}: {
  readonly item: FinishedShown;
  readonly onOpen: () => void;
  readonly onSeen: () => Promise<void>;
}) {
  const gt = useGT();
  const label = shownWorkLabel(item, useMessages());
  return (
    <Line
      environmentId={item.owner.environmentId}
      onOpen={onOpen}
      onSeen={onSeen}
      seenLabel={gt`Mark as seen`}
      className="py-1"
      icon={
        <BesideItemIcon
          item={item}
          aria-hidden
          className="mt-px size-3.5 shrink-0 text-muted-foreground"
        />
      }
    >
      <span dir="auto" className="min-w-0 flex-1 truncate text-foreground text-xs">
        {label}
      </span>
    </Line>
  );
}

function FilesLine({
  files,
  onOpen,
  onSeen,
}: {
  readonly files: FinishedChat["files"];
  readonly onOpen: () => void;
  readonly onSeen: () => Promise<void>;
}) {
  const gt = useGT();
  const count = files.length;
  const names = `${files
    .slice(0, FILES_NAMED)
    .map(({ path }) => fileBasename(path))
    .join(", ")}${count > FILES_NAMED ? ", …" : ""}`;
  const line = gt`${plural(
    { count },
    {
      one: part`${{ count }} file: ${{ names }}`,
      other: part`${{ count }} files: ${{ names }}`,
    },
  )}`;
  return (
    <Line
      environmentId={files[0]!.owner.environmentId}
      onOpen={onOpen}
      onSeen={onSeen}
      seenLabel={gt`Mark as seen`}
      className="py-1"
      icon={<FilesIcon aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground" />}
    >
      <SharedTooltipTrigger
        render={
          <span dir="auto" className="min-w-0 flex-1 truncate text-muted-foreground text-xs" />
        }
        label={files.map(({ path }) => path).join("\n")}
        side="bottom"
      >
        {line}
      </SharedTooltipTrigger>
    </Line>
  );
}

/** One row to open, with the button that marks it as seen; a mouse sees that on hover. */
function Line({
  environmentId,
  icon,
  className,
  seenLabel,
  onOpen,
  onSeen,
  children,
}: {
  readonly environmentId: FinishedChat["ref"]["environmentId"];
  readonly icon: ReactNode;
  readonly className: string;
  readonly seenLabel: string;
  readonly onOpen: () => void;
  readonly onSeen: () => Promise<void>;
  readonly children: ReactNode;
}) {
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [marking, setMarking] = useState(false);
  return (
    <div className="group/line flex items-start rounded-md hover:bg-accent">
      <button
        type="button"
        data-attention-open
        onClick={onOpen}
        className={cn(
          "flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md ps-2.5 pe-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          className,
        )}
      >
        {icon}
        {children}
      </button>
      {allowed ? (
        <SharedTooltipTrigger
          render={
            <span className="flex shrink-0 pe-1 opacity-0 group-focus-within/line:opacity-100 group-hover/line:opacity-100 pointer-coarse:opacity-100" />
          }
          label={seenLabel}
        >
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={seenLabel}
            disabled={marking}
            onClick={() => {
              setMarking(true);
              void onSeen().then(() => setMarking(false));
            }}
          >
            <CheckIcon />
          </Button>
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}
