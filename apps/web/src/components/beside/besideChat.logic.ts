import type {
  BesideChatFile,
  BesideChatItem,
  BesideChatShow,
  EnvironmentId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ShownWork,
  TurnItemId,
} from "@concordia/contracts";
import { htmlRenderShow, isBesideChatFile } from "@concordia/shared/besideChat";
import { toKindScopedComposerContextId } from "@concordia/shared/composerContextReferences";
import { besideChatFromToolItem, htmlRenderFromToolItem } from "@concordia/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { retirableShowTabs, type RightPanelSurface } from "~/rightPanelStore";

const ITEM_KINDS = {
  page: msg({ context: "a web page an agent made" })`Page`,
  image: msg("Picture"),
  video: msg("Video"),
  diagram: msg("Diagram"),
  note: msg({ context: "a short text an agent wrote" })`Note`,
} as const;

/** What to call an item: its caption, or else the most telling name it has. */
export function besideItemLabel(item: BesideChatItem, resolve: MessageResolver): string {
  if (item.caption !== undefined) return item.caption;
  if (item.kind === "web") return URL.parse(item.url)?.host || item.url;
  // The server names text it was given after the item's id.
  if (!item.name.startsWith(`${item.id}.`)) return item.name;
  return /^\d+$/.test(item.id) ? resolve(ITEM_KINDS[item.kind]) : item.id;
}

/** What to call something an agent showed that only its chat's row describes. */
export const shownWorkLabel = (item: OrchestrationV2ShownWork, resolve: MessageResolver): string =>
  item.label ?? (item.kind === "web" ? item.showId : resolve(ITEM_KINDS[item.kind]));

/** The item `step` places on, going round at the ends. */
export function besideItemAfter(show: BesideChatShow, itemId: string, step: number): string {
  const index = show.items.findIndex((item) => item.id === itemId);
  const count = show.items.length;
  return show.items[(index + step + count) % count]!.id;
}

/** The pictures shown together with `item`, itself included; empty when it stands alone. */
export function besideGroup(show: BesideChatShow, item: BesideChatItem) {
  if (item.kind !== "image" || item.group === undefined) return [];
  const together = show.items.filter(
    (entry) => entry.kind === "image" && entry.group === item.group,
  );
  return together.length > 1 ? together : [];
}

/** How many columns show pictures of these width-to-height ratios largest in the given area. */
export function bestColumns(
  ratios: ReadonlyArray<number>,
  area: { readonly width: number; readonly height: number },
  space: { readonly gap: number; readonly label: number },
): number {
  let best = { columns: 1, shown: -1 };
  for (let columns = 1; columns <= ratios.length; columns++) {
    const rows = Math.ceil(ratios.length / columns);
    const width = (area.width - space.gap * (columns - 1)) / columns;
    const height = (area.height - space.gap * (rows - 1)) / rows - space.label;
    if (width <= 0 || height <= 0) continue;
    const shown = ratios.reduce((sum, ratio) => {
      const drawn = Math.min(width, height * ratio);
      return sum + (drawn * drawn) / ratio;
    }, 0);
    if (shown > best.shown) best = { columns, shown };
  }
  return best.columns;
}

/** The largest size for two pictures of one width in an area; the taller one ends lower. */
export function overlaidSize(
  ratios: readonly [number, number],
  area: { readonly width: number; readonly height: number },
  label: number,
) {
  const ratio = Math.min(...ratios);
  const width = Math.max(0, Math.min(area.width, (area.height - label) * ratio));
  return { width, height: width / ratio };
}

const MENTION_LIMIT = 8;

/** What the panel shows, as `@` suggestions. The tab in front comes first. */
export function matchShownItems(
  input: {
    readonly surfaces: ReadonlyArray<RightPanelSurface>;
    readonly activeSurfaceId: string | null;
    readonly environmentId: EnvironmentId;
    readonly query: string;
  },
  resolve: MessageResolver,
) {
  const query = input.query.trim().toLowerCase();
  return input.surfaces
    .flatMap((surface) => (surface.kind === "beside" ? [surface] : []))
    .toSorted(
      (left, right) =>
        Number(right.id === input.activeSurfaceId) - Number(left.id === input.activeSurfaceId),
    )
    .flatMap(({ show }) =>
      show.items.filter(isBesideChatFile).map((file) => ({
        id: `shown:${show.id}:${file.id}`,
        type: "shown" as const,
        environmentId: input.environmentId,
        file,
        name: mentionName(show, file, resolve),
        label: besideItemLabel(file, resolve),
        description: show.title,
      })),
    )
    .filter((item) =>
      [item.label, item.description, item.file.id].some((text) =>
        text.toLowerCase().includes(query),
      ),
    )
    .slice(0, MENTION_LIMIT);
}

/** The agent reads this name, so it says which show and which item is meant. */
function mentionName(show: BesideChatShow, file: BesideChatFile, resolve: MessageResolver) {
  const extension = /\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0] ?? "";
  const label = besideItemLabel(file, resolve);
  const said = label.endsWith(extension) ? label.slice(0, label.length - extension.length) : label;
  const name = show.items.length > 1 ? `${show.title} - ${said}` : show.title;
  return `${name
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .slice(0, 160)
    .trim()}${extension}`;
}

export const shownItemRecord = (item: ReturnType<typeof matchShownItems>[number]) => {
  const kind: "image" | "file" = item.file.kind === "image" ? "image" : "file";
  const record = {
    version: 1 as const,
    contextId: toKindScopedComposerContextId(kind, item.file.attachmentId),
    label: item.name,
    attachmentId: item.file.attachmentId,
    name: item.name,
    mimeType: item.file.mimeType,
    // Read from the file itself when it is added to the message.
    sizeBytes: 0,
  };
  return kind === "image" ? { ...record, kind } : { ...record, kind };
};

/** The address of the item a show opens at, or null when that is a file. */
export function besideItemAddress(show: BesideChatShow, itemId: string | undefined) {
  const item = show.items.find((entry) => entry.id === itemId) ?? show.items[0];
  return item?.kind === "web" ? item.url : null;
}

/** The address of a show that is only a web page, which opens as a tab of the browser. */
export const besideShowAddress = (show: BesideChatShow): string | null => {
  const [item, ...others] = show.items;
  return item?.kind === "web" && others.length === 0 ? item.url : null;
};

/**
 * What the newest run showed since the user last answered or wrote, oldest first. An old chat opens
 * as the user left it.
 */
export function latestShowCalls(rows: ReadonlyArray<ShowRow>, messages: WrittenMessages) {
  const calls: Array<{
    readonly id: TurnItemId;
    readonly at: number;
    readonly ordinal: number;
    readonly show: BesideChatShow;
  }> = [];
  let runId: ShowRow["item"]["runId"] = null;
  let lastWrittenAt = -Infinity;
  for (const row of rows.toReversed()) {
    const { item, visibility } = row;
    runId ??= item.runId;
    if (item.runId !== null && item.runId !== runId) break;
    if (isUserInput(row)) {
      const at = writtenAt(row, messages);
      if (at === undefined) break;
      lastWrittenAt = Math.max(lastWrittenAt, at);
      continue;
    }
    // A fork carries the items of its source, which showed them there.
    if (visibility !== "local") continue;
    const show = showOf(item);
    if (show === undefined || shownAt(row) <= lastWrittenAt) continue;
    calls.unshift({
      id: item.id,
      at: DateTime.toEpochMillis(item.updatedAt),
      ordinal: item.ordinal,
      show,
    });
  }
  return calls;
}

/** The user's own message, or a question they answered or closed. */
const isUserInput = ({ item }: ShowRow) =>
  (item.type === "user_message" &&
    item.createdBy === "user" &&
    item.senderThreadId === undefined &&
    item.scheduledTaskId === undefined) ||
  (item.type === "user_input_request" &&
    (item.status === "cancelled" ||
      // Asking back about a question completes it without an answer.
      (item.status === "completed" && item.questionAnswer !== undefined)));

type WrittenMessages = ReadonlyArray<
  Pick<OrchestrationV2ConversationMessage, "id" | "createdAt" | "sentAt">
>;

/**
 * When the user wrote a message. One that waited in the queue gets its row at delivery, so a show
 * above that row can still be newer than the message.
 */
function writtenAt({ item }: ShowRow, messages: WrittenMessages) {
  if (item.type !== "user_message") return undefined;
  const message = messages.find(({ id }) => id === item.messageId);
  if (message === undefined) return undefined;
  return message.sentAt === undefined
    ? DateTime.toEpochMillis(message.createdAt)
    : Date.parse(message.sentAt);
}

const shownAt = ({ item }: ShowRow) => DateTime.toEpochMillis(item.completedAt ?? item.updatedAt);

/**
 * Open shows whose task is over: the user has answered or written since the agent showed them. One
 * that `rows` doesn't hold belongs to a side chat or to older history, so it is left alone.
 */
export function finishedShowIds(
  rows: ReadonlyArray<ShowRow>,
  panel: Parameters<typeof retirableShowTabs>[0],
  messages: WrittenMessages,
): ReadonlyArray<string> {
  // A show that mixes a web page with other items has a tab of its own and one in the browser.
  const open = [...new Set(retirableShowTabs(panel).map(({ showId }) => showId))];
  if (open.length === 0) return open;
  return open.filter((id) => {
    const shown = rows.findLastIndex(
      (row) => row.visibility === "local" && showOf(row.item)?.id === id,
    );
    const row = rows[shown];
    return (
      row !== undefined &&
      rows
        .slice(shown + 1)
        .some(
          (later) => isUserInput(later) && (writtenAt(later, messages) ?? Infinity) >= shownAt(row),
        )
    );
  });
}

export function findEarlierShow(
  rows: ReadonlyArray<ShowRow>,
  threadId: ShowRow["item"]["threadId"],
  showId: string,
  beforeOrdinal: number,
) {
  for (const { item } of rows.toReversed()) {
    if (item.threadId !== threadId || item.ordinal >= beforeOrdinal) continue;
    const show = showOf(item);
    if (show?.id === showId) return { show, itemId: item.id, ordinal: item.ordinal };
  }
  return undefined;
}

type ShowRow = Pick<OrchestrationV2ProjectedTurnItem, "item" | "visibility">;

export function showOf(item: ShowRow["item"]): BesideChatShow | undefined {
  if (item.type !== "dynamic_tool" || item.status !== "completed") return undefined;
  const page = htmlRenderFromToolItem(item);
  return page === undefined ? besideChatFromToolItem(item) : htmlRenderShow(page);
}
