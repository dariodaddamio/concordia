import {
  type BesideChatItem,
  IsoDateTime,
  MessageId,
  type OrchestrationV2FinishedWork,
  OrchestrationV2ShownWork,
  type OrchestrationV2TurnItem,
  ThreadId,
  TurnItemId,
} from "@concordia/contracts";
import { htmlRenderShow, isBesideChatFile } from "@concordia/shared/besideChat";
import { isAbsolutePath, workspaceRelativeFilePath } from "@concordia/shared/path";
import { besideChatFromToolItem, htmlRenderFromToolItem } from "@concordia/shared/toolOutput";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const MAX_SHOWN = 24;
const MAX_FILES = 24;
/** Rows a shell reads per chat, newest first: both lists and the result. */
export const MAX_FINISHED_WORK_ROWS = 60;

/** What a person reads or looks at, as opposed to code. */
const DOCUMENT_EXTENSION = /\.(?:md|html?|pdf|png|jpe?g|webp|gif|svg|mp4|docx|xlsx|pptx|csv)$/i;
/** Folders whose files are installed or made by a tool, not written for a person. */
const GENERATED_FOLDER =
  /^(?:node_modules|bower_components|vendor|\.git|\.hg|\.svn|\.?cache|\.[\w.-]*[_-]cache|__\w+__|\.next|\.nuxt|\.turbo|\.vite|\.parcel-cache|\.svelte-kit|\.gradle|\.tox|\.?venv|dist|build|target|coverage|\.nyc_output)$/i;

const Detail = Schema.Struct({
  messageId: Schema.optionalKey(MessageId),
  opening: Schema.optionalKey(Schema.String),
  showId: Schema.optionalKey(Schema.String),
  itemId: Schema.optionalKey(Schema.String),
  attachmentId: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(OrchestrationV2ShownWork.fields.kind),
  label: Schema.optionalKey(Schema.String),
});
const Entry = Schema.Struct({
  key: Schema.String,
  path: Schema.NullOr(Schema.String),
  detail: Detail,
});
export type FinishedWorkEntry = typeof Entry.Type;
export const encodeFinishedWorkEntries = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Entry)),
);

export const fileEntry = (path: string): FinishedWorkEntry => ({
  key: `file:${path}`,
  path,
  detail: {},
});

const labelOf = (item: BesideChatItem, title: string, alone: boolean): string | undefined => {
  if (item.caption !== undefined) return item.caption;
  if (alone) return title;
  if (!isBesideChatFile(item)) return URL.parse(item.url)?.host || item.url;
  // The server names text it was given after the item's id.
  if (!item.name.startsWith(`${item.id}.`)) return item.name;
  return /^\d+$/.test(item.id) ? undefined : item.id;
};

/** What a finished tool call showed the user, or undefined when it showed nothing. */
export function shownWork(item: OrchestrationV2TurnItem) {
  if (item.type !== "dynamic_tool" || item.status !== "completed") return undefined;
  const page = htmlRenderFromToolItem(item);
  const show = page === undefined ? besideChatFromToolItem(item) : htmlRenderShow(page);
  if (show === undefined) return undefined;
  const prefix = `shown:${item.threadId}:${show.id}:`;
  const entries = show.items.map((entry): FinishedWorkEntry => {
    const label = labelOf(entry, show.title, show.items.length === 1);
    return {
      key: `${prefix}${entry.id}`,
      path: null,
      detail: {
        showId: show.id,
        itemId: entry.id,
        ...(isBesideChatFile(entry) ? { attachmentId: entry.attachmentId } : {}),
        kind: entry.kind,
        ...(label === undefined ? {} : { label }),
      },
    };
  });
  return { prefix, entries, paths: inputPaths(item.input) };
}

function inputPaths(input: unknown): ReadonlyArray<string> {
  if (!Predicate.isObject(input)) return [];
  const own = "path" in input ? [input.path] : [];
  const items = "items" in input && Array.isArray(input.items) ? input.items : [];
  return [
    ...own,
    ...items.map((item: unknown) => (Predicate.hasProperty(item, "path") ? item.path : undefined)),
  ].filter(Predicate.isString);
}

/** The path inside the chat's folder, or null for a file that the files viewer cannot open. */
export const pathInWorkspace = (path: string, root: string): string | null => {
  const relative = (
    isAbsolutePath(path) ? workspaceRelativeFilePath(path, root) : path.replaceAll("\\", "/")
  )?.replace(/^(?:\.\/)+/, "");
  return relative === undefined || relative === "" || relative.split("/").includes("..")
    ? null
    : relative;
};

/** The documents and pictures a finished file change wrote, and what it took away. */
export function changedDocuments(item: OrchestrationV2TurnItem) {
  if (item.type !== "file_change" || item.status !== "completed") return undefined;
  const written = new Set<string>();
  const removed = new Set<string>();
  const changes = item.changes?.length
    ? item.changes
    : [{ operation: item.operation ?? "edit", path: item.fileName, oldPath: undefined }];
  for (const { operation, path, oldPath } of changes) {
    if (oldPath !== undefined) removed.add(oldPath);
    (/^(?:delete|remove)/i.test(operation) ? removed : written).add(path);
  }
  const documents = (paths: ReadonlySet<string>) =>
    [...paths].filter((path) => DOCUMENT_EXTENSION.test(path));
  const found = { written: documents(written), removed: documents(removed) };
  return found.written.length + found.removed.length === 0 ? undefined : found;
}

export const writtenByATool = (relativePath: string) =>
  relativePath
    .split("/")
    .slice(0, -1)
    .some((folder) => GENERATED_FOLDER.test(folder));

/** Whether the chat's own list of changed files leaves this one out whatever Git says. */
export const isHiddenPath = (relativePath: string) => /(?:^|\/)[_.]/.test(relativePath);

const Rows = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      key: Schema.String,
      kind: Schema.String,
      threadId: ThreadId,
      turnItemId: Schema.NullOr(TurnItemId),
      path: Schema.NullOr(Schema.String),
      listed: Schema.Number,
      finishedAt: IsoDateTime,
      detail: Detail,
    }),
  ),
);
export const decodeFinishedWorkRows = Schema.decodeUnknownEffect(Rows);

/**
 * What the user has not looked at. A visit covers the result, and with it the files that the
 * chat's own list of changes shows.
 */
export function unseenFinishedWork(
  rows: typeof Rows.Type,
  ownerId: string,
  lastVisitedAtMs: number | null,
): OrchestrationV2FinishedWork | undefined {
  const shown: OrchestrationV2ShownWork[] = [];
  const files: Array<NonNullable<OrchestrationV2FinishedWork["files"]>[number]> = [];
  let result: OrchestrationV2FinishedWork["result"];
  for (const { key, kind, threadId, turnItemId, path, listed, finishedAt, detail } of rows) {
    const visited = lastVisitedAtMs === null || Date.parse(finishedAt) <= lastVisitedAtMs;
    if (kind === "result") {
      if (visited || detail.messageId === undefined || detail.opening === undefined) continue;
      result = { finishedAt, messageId: detail.messageId, opening: detail.opening };
    } else if (kind === "file") {
      if (path === null || (listed === 1 && visited) || files.length === MAX_FILES) continue;
      files.push({ key, path, writtenAt: finishedAt });
    } else {
      const { showId, itemId, attachmentId, kind: made, label } = detail;
      if (turnItemId === null || showId === undefined || itemId === undefined) continue;
      if (made === undefined || shown.length === MAX_SHOWN) continue;
      shown.push({
        key,
        ...(threadId === ownerId ? {} : { threadId }),
        turnItemId,
        showId,
        itemId,
        ...(attachmentId === undefined ? {} : { attachmentId }),
        kind: made,
        ...(label === undefined ? {} : { label }),
        shownAt: finishedAt,
      });
    }
  }
  if (result === undefined && shown.length === 0 && files.length === 0) return undefined;
  return {
    ...(result === undefined ? {} : { result }),
    ...(shown.length === 0 ? {} : { shown }),
    ...(files.length === 0 ? {} : { files }),
  };
}
