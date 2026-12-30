import {
  FEEDBACK_MAX_FILES,
  type FeedbackFile,
  type FeedbackMention,
  type OrchestrationV2ThreadTranscript,
  type ScopedThreadRef,
} from "@concordia/contracts";
import {
  DEFAULT_FEEDBACK_REPOSITORY,
  feedbackTitle,
  parseFeedbackRepository,
} from "@concordia/shared/feedback";
import { questionReply, questionRequestsById } from "@concordia/shared/questionAnswers";
import { errorForSharing, redactForSharing } from "@concordia/shared/redactText";

import type { AppError } from "../../lib/appErrors";

export const FEEDBACK_REPOSITORY =
  import.meta.env.CONCORDIA_FEEDBACK_REPOSITORY || DEFAULT_FEEDBACK_REPOSITORY;

export const REPORTED_MS = 10 * 60_000;
/** One name is left for the report, and the rest for chats sent with their messages. */
export const MAX_PICTURES = 6;
export const MAX_CHATS_WITH_MESSAGES = FEEDBACK_MAX_FILES - MAX_PICTURES - 1;

export interface FeedbackPicture {
  readonly id: string;
  readonly file: File;
}

export interface DraftMention {
  /** The words that stand for it in the text. Taking them out takes the mention out. */
  readonly token: string;
  readonly mention: FeedbackMention;
  /** Where a chat's messages can be read, should the person ask to add them. */
  readonly thread?: ScopedThreadRef;
  /** The chat's messages, once the person asked to add them. */
  readonly messages?: string;
}

export interface FeedbackDraft {
  readonly id: string;
  readonly text: string;
  readonly mentions: ReadonlyArray<DraftMention>;
  readonly pictures: ReadonlyArray<FeedbackPicture>;
  /** "What happened just now", as it will be sent; null while the person leaves it out. */
  readonly report: string | null;
}

export const emptyFeedbackDraft = (id: string): FeedbackDraft => ({
  id,
  text: "",
  mentions: [],
  pictures: [],
  report: null,
});

export const isFeedbackDraftEmpty = (draft: FeedbackDraft) =>
  draft.text.trim() === "" && draft.pictures.length === 0;

export const activeMentions = (draft: Pick<FeedbackDraft, "text" | "mentions">) =>
  draft.mentions.filter(({ token }) => draft.text.includes(token));

/** A file to send: its text is shown to the person, a picture is shown as a picture. */
export type OutgoingFile =
  | { readonly name: string; readonly text: string }
  | { readonly name: string; readonly picture: File };

const PICTURE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Everything that leaves the computer. The dialog shows it, sends it and saves it from here. */
export function outgoingFeedback(draft: FeedbackDraft) {
  const mentions = activeMentions(draft);
  const files: ReadonlyArray<OutgoingFile> = [
    ...draft.pictures.map(({ file }, index) => ({
      name: `picture-${index + 1}.${PICTURE_EXTENSIONS[file.type] ?? "png"}`,
      picture: file,
    })),
    ...mentions
      .flatMap(({ messages }) => (messages === undefined ? [] : [messages]))
      .map((text, index) => ({ name: `chat-${index + 1}.txt`, text })),
    ...(draft.report === null ? [] : [{ name: "what-happened.txt", text: draft.report }]),
  ];
  return {
    text: draft.text.trim(),
    mentions: mentions.map(({ mention }) => mention),
    files,
  };
}

export type OutgoingFeedback = ReturnType<typeof outgoingFeedback>;

/** All words of it, to read from top to bottom. `body` is the issue's own text. */
export function readableFeedback(outgoing: OutgoingFeedback, body: string): string {
  return [
    feedbackTitle(outgoing.text),
    body,
    ...outgoing.files.flatMap((file) => ("text" in file ? [`${file.name}\n\n${file.text}`] : [])),
  ].join("\n\n----\n\n");
}

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
};

export const encodeFeedbackFiles = (
  files: ReadonlyArray<OutgoingFile>,
): Promise<ReadonlyArray<FeedbackFile>> =>
  Promise.all(
    files.map(async (file) => ({
      name: file.name,
      data: base64(
        "text" in file
          ? new TextEncoder().encode(file.text)
          : new Uint8Array(await file.picture.arrayBuffer()),
      ),
    })),
  );

/** Where the feedback goes when no server says so. */
export const feedbackRepository = (repository: string) =>
  parseFeedbackRepository(repository) ?? parseFeedbackRepository(DEFAULT_FEEDBACK_REPOSITORY)!;

/** This app's part of "What happened just now", with the servers' own parts after it. */
export function composeFeedbackReport(input: {
  readonly now: number;
  readonly version: string;
  readonly desktop: boolean;
  readonly system: string;
  readonly page: string;
  readonly error: string | null;
  readonly errors: ReadonlyArray<AppError>;
  /** One per connected server; null for one that gave no answer. */
  readonly servers: ReadonlyArray<string | null>;
}): string {
  const errors = [
    ...(input.error === null ? [] : [{ at: input.now, text: input.error }]),
    ...input.errors.toReversed(),
  ].map(({ at, text }) => `${new Date(at).toISOString()} ${errorForSharing(text)}`);
  return [
    `Concordia ${input.version}, ${input.desktop ? "desktop app" : "browser"}`,
    redactForSharing(`System: ${input.system}`),
    redactForSharing(`Page: ${input.page}`),
    `Time: ${new Date(input.now).toISOString()}`,
    "",
    "App errors in the last ten minutes:",
    ...(errors.length === 0 ? ["none"] : errors),
    "",
    ...(input.servers.length === 0
      ? ["No server was connected."]
      : input.servers.flatMap((text) => [text ?? "A connected server gave no answer.", ""])),
  ]
    .join("\n")
    .trimEnd();
}

const MESSAGES_MAX_LENGTH = 400_000;

/** What was written in a chat, without the agent's tools and their output. */
export function chatMessagesText(transcript: OrchestrationV2ThreadTranscript): string {
  const requests = questionRequestsById(transcript.items.map(({ item }) => item));
  const messages = transcript.items.flatMap(({ item }) => {
    if (item.type === "assistant_message") return [`Agent:\n${item.text}`];
    if (item.type !== "user_message") return [];
    const reply = questionReply(item, requests);
    if (reply === undefined) return [`Person:\n${item.text}`];
    const asked = reply.request.questions.map(({ question }) => question).join("\n");
    return [`Agent asked:\n${asked}`, `Person:\n${reply.text}`];
  });
  const text = redactForSharing(`${transcript.title}\n\n${messages.join("\n\n")}`);
  return text.length > MESSAGES_MAX_LENGTH
    ? `(The beginning is left out.)\n\n${text.slice(-MESSAGES_MAX_LENGTH)}`
    : text;
}
