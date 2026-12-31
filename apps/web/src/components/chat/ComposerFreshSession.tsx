import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Subagent,
} from "@concordia/contracts";
import { isPullRequestWatchTask } from "@concordia/shared/orchestrationV2PendingBackgroundWork";
import { mSource, msg, useGT } from "gt-react";
import { EraserIcon, MapIcon, Minimize2Icon } from "lucide-react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useNowMinute } from "../../hooks/useNowMinute";
import type { MessageResolver } from "../../i18n/messages";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { formatQuietTime } from "./quietTime";

/** Shown while `/clear` is armed; dismissing it keeps the current conversation. */
export function freshSessionBannerItem(
  onUndo: () => void,
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  return {
    id: "fresh-session",
    variant: "info",
    icon: <EraserIcon />,
    title: resolve(msg("Your next message starts a fresh session")),
    description: resolve(msg("The agent won't see earlier messages in this chat.")),
    dismissLabel: resolve(msg("Keep the current session")),
    onDismiss: onUndo,
  };
}

const MAX_NAMED_AGENTS = 3;
const MAX_AGENT_NAME_CHARS = 60;

function agentName(task: OrchestrationV2PendingBackgroundTask, resolve: MessageResolver): string {
  const name = task.description?.split("\n", 1)[0]?.trim();
  if (!name) return resolve(msg("Agent without a name"));
  return name.length > MAX_AGENT_NAME_CHARS ? `${name.slice(0, MAX_AGENT_NAME_CHARS)}…` : name;
}

/**
 * The work that keeps a chat in its full session. A delegated task runs in a chat of its own and a
 * pull request is watched by the server, so a fresh session ends neither.
 */
export function workHoldingSession(
  tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
  subagents: ReadonlyArray<Pick<OrchestrationV2Subagent, "id" | "origin">>,
) {
  const delegated = new Set<string>(
    subagents.flatMap(({ id, origin }) => (origin === "app_owned" ? [id] : [])),
  );
  return tasks.filter((task) => !delegated.has(task.taskId) && !isPullRequestWatchTask(task));
}

/** Shown while the next send compacts an idle chat first. */
export function compactsFirstBannerItem(
  tokens: string,
  onKeep: () => void,
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  return {
    id: "compacts-first",
    variant: "info",
    icon: <Minimize2Icon />,
    title: resolve(msg("Your next message compacts this chat first")),
    description: resolve(
      msg`Concordia has ${{ tokens }} tokens of history summarized, then sends your message.`,
    ),
    dismissLabel: resolve(msg("Keep full history")),
    onDismiss: onKeep,
  };
}

function QuietTitle({ since }: { readonly since: string }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const minutes = Math.floor((Date.parse(useNowMinute()) - Date.parse(since)) / 60_000);
  return gt`Quiet for ${{ duration: formatQuietTime(minutes, locale) }}, a fresh session is next`;
}

/** Shown when a break outlasted the prompt cache; `kept` once the next message stays here. */
export function afterBreakBannerItem(
  {
    since,
    tokens,
    kept,
    onToggle,
  }: {
    readonly since: string;
    readonly tokens: string;
    readonly kept: boolean;
    readonly onToggle: () => void;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  return {
    id: "after-break",
    variant: "info",
    icon: <MapIcon />,
    title: kept ? (
      resolve(msg("Your next message goes on in this session"))
    ) : (
      <QuietTitle since={since} />
    ),
    description: kept
      ? resolve(msg`The agent reads ${{ tokens }} tokens of history again.`)
      : resolve(msg`A map replaces ${{ tokens }} tokens of history.`),
    actions: (
      <Button
        size="xs"
        variant="ghost"
        onPointerDown={(event) => event.preventDefault()}
        onClick={onToggle}
      >
        {kept ? resolve(msg("Start a fresh session")) : resolve(msg("Keep this session"))}
      </Button>
    ),
  };
}

/** Shown once the context is full enough that the server moves the chat to a fresh session. */
export function contextFullBannerItem(
  {
    percent,
    fullAtPercent,
    tokens,
    waitsFor,
    locale,
  }: {
    /** Undefined when the window is unknown. */
    readonly percent: number | undefined;
    /** The chosen percentage. Below it the limit in tokens came first, so tokens are shown. */
    readonly fullAtPercent: number;
    readonly tokens: string;
    readonly waitsFor: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
    readonly locale?: string | undefined;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  const agents = waitsFor.filter((task) => task.kind === "subagent");
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    agents.slice(0, MAX_NAMED_AGENTS).map((task) => agentName(task, resolve)),
  );
  const more = agents.length - MAX_NAMED_AGENTS;
  return {
    id: "context-full",
    variant: "info",
    icon: <MapIcon />,
    title:
      percent === undefined || percent < fullAtPercent
        ? waitsFor.length > 0
          ? resolve(msg`The context holds ${{ tokens }} tokens`)
          : resolve(msg`${{ tokens }} tokens in the context, a fresh session is next`)
        : waitsFor.length > 0
          ? resolve(msg`The context is ${{ percent }}% full`)
          : resolve(msg`Context ${{ percent }}% full, a fresh session is next`),
    description:
      agents.length > 0
        ? more > 0
          ? resolve(
              msg`Waits for ${{ names }}, and ${{ more }} more agents. A fresh session now would lose their work.`,
            )
          : resolve(msg`Waits for ${{ names }}. A fresh session now would lose their work.`)
        : waitsFor.length > 0
          ? resolve(
              msg(
                "A fresh session starts when the background work is done, or before the context runs out.",
              ),
            )
          : resolve(msg("Your next message starts it with a map of this chat.")),
  };
}
