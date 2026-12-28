import {
  type ChatAttachment,
  type OrchestrationV2UserInputQuestion,
  OrchestratorMcpFailure,
  REVIEW_DEFAULT_VERDICTS,
  REVIEW_MAX_TEXT_CHARS,
  type RequestReviewInput,
  type ReviewPicture,
  type ReviewPiece,
  type ReviewShownPiece,
} from "@concordia/contracts";
import { expandHomePath } from "@concordia/provider-core/server/pathExpansion";
import * as HostProcess from "@concordia/shared/HostProcess";
import { mediaKindFromPath } from "@concordia/shared/mediaPreview";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { toHostDrivePath } from "../workspace/hostDrivePath.ts";

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const KINDS = ["picture", "url", "text", "file", "diff"] as const;

/** Turns a review an agent sent into questions, and refuses what the user could not look at. */
export const reviewQuestions = Effect.fn("reviewQuestions")(function* (input: {
  readonly items: RequestReviewInput["items"];
  readonly cwd: string | undefined;
  /** Files already in this chat, which a picture can name by id. */
  readonly attachments: ReadonlyArray<ChatAttachment>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;

  const resolveFile = Effect.fnUntraced(function* (item: string, requested: string) {
    const expanded = expandHomePath(yield* toHostDrivePath(requested), home);
    if (!path.isAbsolute(expanded) && input.cwd === undefined) {
      return yield* refuse(`Item "${item}": use an absolute path for ${requested}.`);
    }
    const resolved = path.isAbsolute(expanded) ? expanded : path.resolve(input.cwd!, expanded);
    const info = yield* fs.stat(resolved).pipe(Effect.orElseSucceed(() => undefined));
    if (info?.type !== "File") {
      return yield* refuse(`Item "${item}": there is no file at ${resolved}.`);
    }
    return resolved;
  });

  const resolvePicture = Effect.fnUntraced(function* (
    item: string,
    requested: string,
  ): Effect.fn.Return<
    ReviewPicture,
    OrchestratorMcpFailure,
    Effect.Services<ReturnType<typeof resolveFile>>
  > {
    const attachment = input.attachments.find((candidate) => candidate.id === requested);
    if (attachment?.type === "image") {
      return { attachmentId: attachment.id, mimeType: attachment.mimeType };
    }
    const file = yield* resolveFile(item, requested);
    if (mediaKindFromPath(file) !== "image") {
      return yield* refuse(`Item "${item}": ${requested} is not a picture. Use \`file\` for it.`);
    }
    return { path: file };
  });

  const resolvePiece = Effect.fnUntraced(function* (item: string, shown: ReviewShownPiece) {
    const caption = shown.caption === undefined ? {} : { caption: shown.caption };
    const compares = shown.before !== undefined || shown.after !== undefined;
    const kinds = KINDS.filter((kind) => shown[kind] !== undefined);
    if (kinds.length + (compares ? 1 : 0) !== 1) {
      return yield* refuse(
        `Item "${item}": each entry in \`show\` holds one of picture, before with after, url, text, file, or diff.`,
      );
    }
    if (compares) {
      if (shown.before === undefined || shown.after === undefined) {
        return yield* refuse(`Item "${item}": give both \`before\` and \`after\`.`);
      }
      return {
        _tag: "compare",
        before: yield* resolvePicture(item, shown.before),
        after: yield* resolvePicture(item, shown.after),
        ...caption,
      } satisfies ReviewPiece;
    }
    if (shown.picture !== undefined) {
      return {
        _tag: "picture",
        picture: yield* resolvePicture(item, shown.picture),
        ...caption,
      } satisfies ReviewPiece;
    }
    if (shown.file !== undefined) {
      return {
        _tag: "file",
        path: yield* resolveFile(item, shown.file),
        ...caption,
      } satisfies ReviewPiece;
    }
    if (shown.url !== undefined) {
      const url = URL.parse(shown.url);
      if (
        !url ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        /[\p{Cc}\p{Cf}]/u.test(shown.url)
      ) {
        return yield* refuse(
          `Item "${item}": use an HTTP or HTTPS address without credentials or hidden characters.`,
        );
      }
      return { _tag: "web", url: url.href, ...caption } satisfies ReviewPiece;
    }
    if (shown.text !== undefined) {
      return { _tag: "text", text: shown.text, ...caption } satisfies ReviewPiece;
    }
    return { _tag: "diff", diff: shown.diff ?? "", ...caption } satisfies ReviewPiece;
  });

  if (new Set(input.items.map((item) => item.id)).size !== input.items.length) {
    return yield* refuse("Use a unique id for each item.");
  }
  const characters = input.items
    .flatMap((item) => item.show)
    .reduce((sum, shown) => sum + (shown.text?.length ?? 0) + (shown.diff?.length ?? 0), 0);
  if (characters > REVIEW_MAX_TEXT_CHARS) {
    return yield* refuse(
      `A review holds ${REVIEW_MAX_TEXT_CHARS} characters of text and diffs. Put long ones in files and use \`file\`.`,
    );
  }
  return yield* Effect.forEach(input.items, (item) =>
    Effect.gen(function* () {
      const verdicts = item.verdicts ?? REVIEW_DEFAULT_VERDICTS;
      if (new Set(verdicts).size !== verdicts.length) {
        return yield* refuse(`Item "${item.id}": use each verdict once.`);
      }
      return {
        id: item.id,
        header: item.title,
        question: item.decide,
        options: verdicts.map((label) => ({ label, description: label })),
        review: {
          pieces: yield* Effect.forEach(item.show, (shown) => resolvePiece(item.id, shown)),
        },
      } satisfies OrchestrationV2UserInputQuestion;
    }),
  );
});
