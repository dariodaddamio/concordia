import type { FeedbackFile, FeedbackMention } from "@concordia/contracts";

export const DEFAULT_FEEDBACK_REPOSITORY = "dariodaddamio/concordia";
/** Gives the issue its label. GitHub ignores labels in the address when a stranger opens it. */
export const FEEDBACK_ISSUE_FORM = "feedback.yml";
/** Carries the pictures and logs, so the repository's own branches stay as they are. */
export const FEEDBACK_FILES_BRANCH = "feedback-files";

const TITLE_MAX_LENGTH = 80;
const REPOSITORY = /^(?:([a-z0-9.-]+(?::\d+)?)\/)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\/[\w.-]+)$/iu;

/** `owner/name`, or `host/owner/name` for a repository outside github.com. */
export function parseFeedbackRepository(repository: string) {
  const match = REPOSITORY.exec(repository.trim());
  const name = match?.[2];
  return name === undefined || name.endsWith("/.") || name.endsWith("/..")
    ? null
    : { host: match?.[1]?.toLowerCase() ?? "github.com", repository: name };
}

export type FeedbackRepository = NonNullable<ReturnType<typeof parseFeedbackRepository>>;

export const feedbackFolder = (id: string) => `feedback/${id}`;

/** The page of a stored file. GitHub shows it as a picture to everyone who may read the repository. */
export const feedbackFileUrl = (target: FeedbackRepository, id: string, name: string) =>
  `https://${target.host}/${target.repository}/blob/${FEEDBACK_FILES_BRANCH}/${feedbackFolder(id)}/${name}?raw=true`;

/** Stays in the issue unseen, so a repeated send finds the issue an earlier one opened. */
export const feedbackMarker = (id: string) => `<!-- concordia-feedback:${id} -->`;

export const isFeedbackPicture = (name: string) => /\.(?:png|jpg|webp|gif)$/u.test(name);

// A plain @word would notify whoever has that name on GitHub.
const withoutNotifications = (text: string) => text.replace(/@(?=[a-z0-9])/giu, "@\u200b");

const inlineCode = (text: string) => `\`${text.replaceAll("`", "'")}\``;

const linkLabel = (text: string) =>
  withoutNotifications(text.replace(/\s+/gu, " ").replace(/[\\[\]<>*_`]/gu, "\\$&"));

/** The first sentence, cut at a word. */
export function feedbackTitle(text: string): string {
  const line = text.trim().split(/\r?\n/u, 1)[0]!.trim();
  const sentence = /^.*?(?:[.!?](?=\s|$)|[。！？])/u.exec(line)?.[0] ?? line;
  const title = withoutNotifications(sentence.replace(/\.$/u, "").trim() || line);
  if (title.length <= TITLE_MAX_LENGTH) return title;
  const cut = title.slice(0, TITLE_MAX_LENGTH);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > TITLE_MAX_LENGTH / 2 ? space : TITLE_MAX_LENGTH).trimEnd()}…`;
}

function mentionLine(mention: FeedbackMention): string {
  switch (mention.kind) {
    case "chat":
      return `- Chat: ${linkLabel(mention.title)} (${inlineCode(mention.id)})`;
    case "issue":
      return `- Issue: [${linkLabel(mention.title)}](<${mention.url.replace(/[<>\s]/gu, "")}>)`;
    case "file":
      return `- File: ${inlineCode(mention.path)}`;
  }
}

const INLINE_LOG_MAX_LENGTH = 12_000;

function logBlock(text: string): string {
  const end =
    text.length > INLINE_LOG_MAX_LENGTH ? `…${text.slice(1 - INLINE_LOG_MAX_LENGTH)}` : text;
  const longestRun = Math.max(2, ...(end.match(/`+/gu) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}text\n${end.toWellFormed().trimEnd()}\n${fence}`;
}

export interface FeedbackContent {
  readonly text: string;
  readonly mentions: ReadonlyArray<FeedbackMention>;
  readonly files: ReadonlyArray<Pick<FeedbackFile, "name">>;
}

/** The text of the issue, or of the saved file. The dialog shows this same text before it is sent. */
export function feedbackBody(
  content: FeedbackContent,
  linkTo: (name: string) => string,
  id?: string,
  inlineLogs: ReadonlyArray<string> = [],
): string {
  const pictures = content.files.filter(({ name }) => isFeedbackPicture(name));
  const others = content.files.filter(({ name }) => !isFeedbackPicture(name));
  return [
    withoutNotifications(content.text.trim()),
    content.mentions.map(mentionLine).join("\n"),
    pictures.map(({ name }) => `![${name}](${linkTo(name)})`).join("\n\n"),
    others.map(({ name }) => `- [${name}](${linkTo(name)})`).join("\n"),
    ...inlineLogs.map(logBlock),
    id === undefined ? "" : feedbackMarker(id),
  ]
    .filter((part) => part !== "")
    .join("\n\n");
}

// Browsers and GitHub both refuse a longer address.
const NEW_ISSUE_URL_MAX_LENGTH = 7_500;

/** GitHub's page for a new issue, filled in. A picture cannot travel in an address. */
export function newFeedbackIssueUrl(
  target: FeedbackRepository,
  content: Pick<FeedbackContent, "text" | "mentions">,
  report: string | null,
): string {
  const address = (body: string) =>
    `https://${target.host}/${target.repository}/issues/new?${new URLSearchParams({
      title: feedbackTitle(content.text),
      template: FEEDBACK_ISSUE_FORM,
      feedback: body,
    })}`;
  const body = feedbackBody({ ...content, files: [] }, (name) => name);
  const lines = report === null ? [] : report.split("\n");
  // Whole lines, so that no half of a surrogate pair or a code fence is left at the cut.
  for (let count = lines.length; count > 0; count--) {
    const url = address(`${body}\n\n\`\`\`text\n${lines.slice(0, count).join("\n")}\n\`\`\``);
    if (url.length <= NEW_ISSUE_URL_MAX_LENGTH) return url;
  }
  const characters = [...body];
  let length = characters.length;
  while (address(characters.slice(0, length).join("")).length > NEW_ISSUE_URL_MAX_LENGTH) {
    length = Math.floor(length * 0.9);
  }
  return address(characters.slice(0, length).join(""));
}
