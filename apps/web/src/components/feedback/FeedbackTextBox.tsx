import { matchComposerThreadItems } from "@concordia/client-runtime/composerThreadItems";
import type { EnvironmentId } from "@concordia/contracts";
import { FEEDBACK_TEXT_MAX_LENGTH } from "@concordia/contracts";
import { redactForSharing } from "@concordia/shared/redactText";
import { useGT, useMessages } from "gt-react";
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";

import { detectComposerTrigger, type ComposerTrigger } from "../../composer-logic";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { useThreadRouteTarget } from "../../hooks/useThreadRouteTarget";
import { basenameOfPath } from "../../pierre-icons";
import {
  useProject,
  useServerConfigs,
  useThreadShell,
  useThreadWorkspace,
  useVisibleThreadShells,
} from "../../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../../state/environments";
import { useIssueList } from "../../state/issues";
import { useComposerPathSearch, useDebouncedValue } from "../../state/queries";
import { threadOpens } from "../../state/threadOpens";
import { markdownProseDirection } from "../../textDirection";
import {
  ComposerCommandMenu,
  composerSuggestionOptionId,
  type ComposerCommandItem,
} from "../chat/ComposerCommandMenu";
import { Textarea } from "../ui/textarea";
import type { DraftMention, FeedbackDraft } from "./feedback.logic";
import { editFeedbackDraft } from "./feedbackDraftStore";

const FILE_LIMIT = 6;
const ISSUE_LIMIT = 5;

function mentionOf(item: ComposerCommandItem): DraftMention | null {
  switch (item.type) {
    case "thread":
      return {
        token: `@${item.label}`,
        mention: { kind: "chat", title: item.label, id: item.thread.threadId },
        thread: item.thread,
      };
    case "issue":
      return {
        token: `@${item.label}`,
        mention: { kind: "issue", title: `${item.label} ${item.description}`, url: item.url },
      };
    case "path": {
      const path = redactForSharing(item.path);
      return { token: `@${path}`, mention: { kind: "file", path } };
    }
    default:
      return null;
  }
}

/** The chats, issues and files an @ finds, for the project of the chat behind the dialog. */
function useMentionItems(trigger: ComposerTrigger | null) {
  const messages = useMessages();
  const [now] = useState(() => Date.now());
  const route = useThreadRouteTarget();
  const threadRef = route?.kind === "server" ? route.threadRef : null;
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  const configs = useServerConfigs();
  const environmentId: EnvironmentId | null =
    threadRef?.environmentId ?? primary ?? connected[0] ?? null;
  const open = trigger !== null && environmentId !== null;
  const query = trigger?.query ?? "";
  const shells = useVisibleThreadShells(open);
  const currentShell = useThreadShell(threadRef);
  const workspace = useThreadWorkspace(threadRef);
  const projectId = workspace?.projectId ?? null;
  const project = useProject(
    environmentId === null || projectId === null ? null : { environmentId, projectId },
  );
  const files = useComposerPathSearch(
    {
      environmentId,
      cwd: open ? (workspace?.worktreePath ?? project?.workspaceRoot ?? null) : null,
      query: open ? query : null,
    },
    messages,
  );
  const issueQuery = useDebouncedValue(query, 180);
  const readsIssues =
    open &&
    query !== "" &&
    issueQuery === query &&
    configs.get(environmentId)?.environment.capabilities.issues === true;
  const issues = useIssueList(
    readsIssues
      ? [
          {
            environmentId,
            input: {
              state: "all",
              limit: ISSUE_LIMIT,
              query: issueQuery,
              ...(projectId === null ? {} : { projectId }),
            },
          },
        ]
      : [],
  );
  if (!open) return { items: [], isLoading: false };

  const chats = matchComposerThreadItems(
    {
      shells,
      environmentId,
      linkedEnvironments: new Map(
        connected.map((id) => [id, configs.get(id)?.environment.label ?? id]),
      ),
      excludeThreadId: null,
      query,
      now,
      threadOpens,
    },
    messages,
  );
  // The chat behind the dialog is the likely one before anything is typed.
  const current: ReadonlyArray<ComposerCommandItem> =
    query === "" && threadRef !== null && currentShell !== null
      ? [
          {
            id: `thread:${threadRef.environmentId}:${threadRef.threadId}`,
            type: "thread",
            thread: threadRef,
            label: currentShell.title,
            description: "",
          },
        ]
      : [];
  const items: ReadonlyArray<ComposerCommandItem> = [
    ...current,
    ...chats,
    ...issues.answers.flatMap(([, { entries }]) =>
      entries.slice(0, ISSUE_LIMIT).map((issue) => ({
        id: `issue:${issue.url}`,
        type: "issue" as const,
        url: issue.url,
        label: issue.displayKey,
        description: issue.title,
      })),
    ),
    ...files.entries.slice(0, FILE_LIMIT).map((entry) => ({
      id: `path:${entry.kind}:${entry.path}`,
      type: "path" as const,
      path: entry.path,
      pathKind: entry.kind,
      searchTarget: files.searchedTarget,
      label: basenameOfPath(entry.path),
      description: entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))),
    })),
  ];
  return { items, isLoading: files.isPending || (readsIssues && issues.isPending) };
}

export function FeedbackTextBox({
  draft,
  disabled,
  textareaRef,
  onSubmit,
}: {
  readonly draft: FeedbackDraft;
  readonly disabled: boolean;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onSubmit: () => void;
}) {
  const gt = useGT();
  const listId = useId();
  const appearance = useRenderedAppearance();
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const lastTrigger = useRef<string | null>(null);
  const { items, isLoading } = useMentionItems(trigger);
  const active = items.find(({ id }) => id === highlightedId) ?? items[0] ?? null;

  const readTrigger = (text: string, cursor: number) => {
    const next = detectComposerTrigger(text, cursor);
    const path = next?.kind === "path" ? next : null;
    const key = path === null ? null : `${path.rangeStart}:${path.query}`;
    if (key === lastTrigger.current) return;
    lastTrigger.current = key;
    setHighlightedId(null);
    setTrigger(path);
  };

  const pick = (item: ComposerCommandItem) => {
    const added = mentionOf(item);
    const textarea = textareaRef.current;
    if (added === null || trigger === null || textarea === null) return;
    const before = draft.text.slice(0, trigger.rangeStart);
    const after = draft.text.slice(trigger.rangeEnd).replace(/^ /u, "");
    const text = `${before}${added.token} ${after}`.slice(0, FEEDBACK_TEXT_MAX_LENGTH);
    const cursor = before.length + added.token.length + 1;
    lastTrigger.current = null;
    flushSync(() => {
      setTrigger(null);
      editFeedbackDraft(draft.id, ({ mentions }) => ({
        text,
        mentions: mentions.some(({ token }) => token === added.token)
          ? mentions
          : [...mentions, added],
      }));
    });
    textarea.focus();
    textarea.setSelectionRange(cursor, cursor);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!event.repeat) onSubmit();
      return;
    }
    if (trigger === null) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setTrigger(null);
      return;
    }
    if (active === null) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = items.findIndex(({ id }) => id === active.id);
      setHighlightedId(items[(index + step + items.length) % items.length]!.id);
      return;
    }
    if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
      event.preventDefault();
      pick(active);
    }
  };

  return (
    <div className="relative">
      <Textarea
        ref={textareaRef}
        rows={5}
        dir={markdownProseDirection(draft.text)}
        aria-label={gt`Your feedback`}
        aria-controls={trigger === null ? undefined : listId}
        aria-activedescendant={
          trigger === null || active === null
            ? undefined
            : composerSuggestionOptionId(listId, active.id)
        }
        placeholder={gt`What happened, or what would you like?`}
        maxLength={FEEDBACK_TEXT_MAX_LENGTH}
        value={draft.text}
        disabled={disabled}
        onChange={(event) => {
          const { value, selectionStart } = event.target;
          editFeedbackDraft(draft.id, () => ({ text: value }));
          readTrigger(value, selectionStart);
        }}
        onSelect={(event) => {
          const { value, selectionStart, selectionEnd } = event.currentTarget;
          if (selectionStart === selectionEnd) readTrigger(value, selectionStart);
        }}
        onBlur={() => setTrigger(null)}
        onKeyDown={onKeyDown}
      />
      {trigger === null ? null : (
        <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-2xl bg-popover shadow-lg">
          <ComposerCommandMenu
            detached
            listId={listId}
            items={[...items]}
            resolvedTheme={appearance}
            isLoading={isLoading}
            triggerKind="path"
            emptyStateText={gt`Type a part of a chat's, an issue's or a file's name.`}
            activeItemId={active?.id ?? null}
            onHighlightedItemChange={setHighlightedId}
            onSelect={pick}
          />
        </div>
      )}
    </div>
  );
}
