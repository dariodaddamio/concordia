import {
  BESIDE_CHAT_MAX_REFERENCE_BYTES,
  type BesideChatFile,
  type BesideChatItem,
  BesideChatShow,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type ShowBesideChatInput,
  type ThreadId,
} from "@concordia/contracts";
import { mermaidSourceLoadsResources } from "@concordia/shared/besideChat";
import { hostPreviewMimeTypeFromExtension } from "@concordia/shared/filePreview";
import { videoMimeType } from "@concordia/shared/video";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { makeOpenCallerFile } from "../assets/CallerFile.ts";
import { isImageBytes } from "../assets/imageBytes.ts";
import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { createAttachmentId, parseAttachmentUuid } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as RecentShows from "./RecentShows.ts";

export class BesideChatRefusedError extends Schema.TaggedError<BesideChatRefusedError>()(
  "BesideChatRefusedError",
  { reason: Schema.Literals(["invalid", "denied"]), message: Schema.String },
) {}

export class BesideChatStoreError extends Schema.TaggedError<BesideChatStoreError>()(
  "BesideChatStoreError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The items could not be saved.";
  }
}

const encodeShow = Schema.encodeEffect(Schema.fromJsonString(BesideChatShow));

const refuse = (message: string) => new BesideChatRefusedError({ reason: "invalid", message });

const SOURCES = ["path", "html", "mermaid", "markdown", "url"] as const;
const MAX_NOTE_BYTES = 1024 * 1024;
const SNIFFED_BYTES = 4096;
const IMAGE_EXTENSION = /^\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)$/;
/** What a browser plays; others would open as an empty player. */
const VIDEO_EXTENSION = /^\.(?:mp4|m4v|mov|webm|ogv)$/;

const isVideoBytes = (bytes: Buffer) =>
  bytes.toString("latin1", 4, 8) === "ftyp" ||
  bytes.readUInt32BE(0) === 0x1a45dfa3 ||
  bytes.toString("latin1", 0, 4) === "OggS";

type Input = ShowBesideChatInput["items"][number];
type Stored = Pick<BesideChatFile, "kind" | "name" | "mimeType"> & {
  readonly extension: string;
  readonly content: Buffer | string;
};

export class BesideChat extends Context.Service<
  BesideChat,
  {
    /**
     * Saves what an agent wants the user to see, and returns the show that clients open. The files
     * become the thread's own, so they stay after the originals change or go.
     */
    readonly show: (
      input: ShowBesideChatInput & {
        readonly threadId: ThreadId;
        /** Whether the caller may have local files read for it. */
        readonly localFiles: boolean;
      },
    ) => Effect.Effect<BesideChatShow, BesideChatRefusedError | BesideChatStoreError>;
  }
>()("concordia/besideChat/BesideChat") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const recentShows = yield* RecentShows.RecentShows;
  const openCallerFile = yield* makeOpenCallerFile;

  const diagram = Effect.fnUntraced(function* (label: string, source: string, name: string) {
    if (mermaidSourceLoadsResources(source)) {
      return yield* refuse(
        `${label}: the diagram must have no HTML tags such as <br/>, no links, no node metadata and no %%{init}%% config.`,
      );
    }
    return {
      kind: "diagram",
      name,
      mimeType: "text/vnd.mermaid",
      extension: "mmd",
      content: source,
    } satisfies Stored;
  });

  const note = (content: string, name: string) =>
    ({ kind: "note", name, mimeType: "text/markdown", extension: "md", content }) satisfies Stored;

  const readFile = Effect.fn("BesideChat.readFile")(
    function* (label: string, filePath: string) {
      const file = yield* openCallerFile(filePath).pipe(
        Effect.mapError(({ missing }) =>
          refuse(
            missing
              ? `${label}: ${filePath} does not exist.`
              : `${label}: ${filePath} cannot be read. Pass an absolute path to a regular file.`,
          ),
        ),
      );
      const name = path.basename(file.realPath).slice(-200);
      const extension = path.extname(file.realPath).toLowerCase();
      const text = extension === ".mmd" || extension === ".mermaid" || extension === ".md";
      const limit = text ? MAX_NOTE_BYTES : PROVIDER_SEND_TURN_MAX_FILE_BYTES;
      if (file.info.size > BigInt(limit)) {
        return yield* refuse(
          `${label}: ${filePath} is larger than ${Math.floor(limit / 1024 / 1024)} MiB.`,
        );
      }
      const read = (length: number) =>
        file
          .read(length)
          .pipe(Effect.mapError(() => refuse(`${label}: ${filePath} cannot be read.`)));
      const size = Number(file.info.size);
      if (text) {
        const content = (yield* read(size)).toString("utf8");
        if (content.includes("\0")) {
          return yield* refuse(`${label}: ${filePath} is not a text file.`);
        }
        return extension === ".md" ? note(content, name) : yield* diagram(label, content, name);
      }
      const image = IMAGE_EXTENSION.test(extension);
      if (!image && !VIDEO_EXTENSION.test(extension)) {
        return yield* refuse(
          `${label}: use a picture, GIF, mp4 or webm video, .html, .mmd or .md file, not ${name}.`,
        );
      }
      // The bytes decide, so a renamed .env or key is never shown as a picture.
      const head = yield* read(Math.min(size, SNIFFED_BYTES));
      if (size < 12 || !(image ? isImageBytes(head) : isVideoBytes(head))) {
        return yield* refuse(
          `${label}: ${filePath} does not contain a ${image ? "picture" : "video"}.`,
        );
      }
      const mimeType = image
        ? hostPreviewMimeTypeFromExtension(extension)
        : videoMimeType({ name, mimeType: "" });
      return {
        kind: image ? "image" : "video",
        name,
        mimeType: mimeType ?? "application/octet-stream",
        extension: extension.slice(1),
        content: yield* read(size),
      } satisfies Stored;
    },
    (effect) => Effect.scoped(effect),
  );

  const link = Effect.fnUntraced(function* (label: string, requested: string) {
    const url = URL.parse(requested);
    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      /[\p{Cc}\p{Cf}]/u.test(requested)
    ) {
      return yield* refuse(
        `${label}: use an http or https address without credentials or hidden characters.`,
      );
    }
    return url.href;
  });

  const show = Effect.fn("BesideChat.show")(function* (
    input: ShowBesideChatInput & { readonly threadId: ThreadId; readonly localFiles: boolean },
  ) {
    const ids = input.items.map((item, index) => item.id ?? String(index + 1));
    if (new Set(ids).size !== ids.length) {
      return yield* refuse("Use a unique id for each item.");
    }
    const written: string[] = [];

    const store = Effect.fnUntraced(function* (file: Stored) {
      const attachmentId = createAttachmentId(input.threadId, file.extension);
      const filePath =
        attachmentId === null
          ? null
          : resolveAttachmentRelativePath({
              attachmentsDir: config.attachmentsDir,
              relativePath: `${attachmentId}.${file.extension}`,
            });
      if (attachmentId === null || filePath === null) {
        return yield* new BesideChatStoreError({ cause: new Error("Invalid thread id.") });
      }
      written.push(filePath);
      yield* (
        typeof file.content === "string"
          ? fileSystem.writeFileString(filePath, file.content)
          : fileSystem.writeFile(filePath, file.content)
      ).pipe(
        Effect.mapError((cause) => new BesideChatStoreError({ cause })),
        Effect.uninterruptible,
      );
      return { kind: file.kind, name: file.name, mimeType: file.mimeType, attachmentId };
    });

    const storePage = Effect.fnUntraced(function* (
      label: string,
      source: HtmlRender.HtmlRenderSource,
      name: string,
    ) {
      const page = yield* htmlRender
        .store({ ...source, threadId: input.threadId, localImages: input.localFiles })
        .pipe(
          Effect.catchTags({
            HtmlRenderStoreError: ({ cause }) => Effect.fail(new BesideChatStoreError({ cause })),
            HtmlRenderLocalImagesDeniedError: (error) =>
              Effect.fail(
                new BesideChatRefusedError({
                  reason: "denied",
                  message: `${label}: ${error.message}`,
                }),
              ),
          }),
          Effect.mapError((error) =>
            error._tag === "BesideChatStoreError" || error._tag === "BesideChatRefusedError"
              ? error
              : refuse(`${label}: ${error.message}`),
          ),
        );
      written.push(page.filePath);
      return {
        kind: "page" as const,
        name,
        mimeType: "text/html",
        attachmentId: page.attachmentId,
      };
    });

    const resolve = Effect.fnUntraced(function* (
      item: Input,
      index: number,
    ): Effect.fn.Return<BesideChatItem, BesideChatRefusedError | BesideChatStoreError> {
      const id = ids[index]!;
      const label = `Item ${id}`;
      if (SOURCES.filter((source) => item[source] !== undefined).length !== 1) {
        return yield* refuse(`${label}: pass exactly one of ${SOURCES.join(", ")}.`);
      }
      const base = { id, ...(item.caption === undefined ? {} : { caption: item.caption }) };
      const named = (extension: string) => `${id}.${extension}`;
      if (item.url !== undefined) {
        return { ...base, kind: "web", url: yield* link(label, item.url) };
      }
      if (item.html !== undefined) {
        return { ...base, ...(yield* storePage(label, { html: item.html }, named("html"))) };
      }
      if (item.mermaid !== undefined) {
        return {
          ...base,
          ...(yield* store(yield* diagram(label, item.mermaid, named("mmd")))),
        };
      }
      if (item.markdown !== undefined) {
        return { ...base, ...(yield* store(note(item.markdown, named("md")))) };
      }
      const filePath = item.path!;
      if (!input.localFiles) {
        return yield* new BesideChatRefusedError({
          reason: "denied",
          message: `${label}: only full-access threads may pass a path. Pass html, mermaid, markdown or url, and put a picture in html as a data: URI.`,
        });
      }
      return /\.html?$/i.test(filePath)
        ? {
            ...base,
            ...(yield* storePage(label, { path: filePath }, path.basename(filePath).slice(-200))),
          }
        : {
            ...base,
            ...(item.group !== undefined &&
            IMAGE_EXTENSION.test(path.extname(filePath).toLowerCase())
              ? { group: item.group }
              : {}),
            ...(yield* store(yield* readFile(label, filePath))),
          };
    });

    return yield* Effect.gen(function* () {
      // One after another: the files are read whole, and a refused item ends the call.
      const items = yield* Effect.forEach(input.items, resolve);
      const first = items.find((item) => item.kind !== "web");
      const id =
        input.id ??
        `show-${(first && parseAttachmentUuid(first.attachmentId)?.slice(0, 8)) ?? "web"}`;
      const result: BesideChatShow = {
        id,
        title: input.title,
        ...(input.layout === "grid" ? { layout: "grid" } : {}),
        items,
      };
      const encoded = yield* encodeShow(result).pipe(
        Effect.mapError((cause) => new BesideChatStoreError({ cause })),
      );
      if (Buffer.byteLength(encoded) > BESIDE_CHAT_MAX_REFERENCE_BYTES) {
        return yield* refuse("Too much at once. Shorten the captions or show fewer items.");
      }
      yield* recentShows.record(input.threadId, result);
      return result;
    }).pipe(
      // A refused or interrupted call leaves no files that nothing refers to.
      Effect.onError(() =>
        Effect.forEach(
          written,
          (filePath) => fileSystem.remove(filePath, { force: true }).pipe(Effect.ignore),
          { discard: true },
        ),
      ),
    );
  });

  return BesideChat.of({ show });
});

export const layer = Layer.effect(BesideChat, make).pipe(Layer.provide(RecentShows.layer));
