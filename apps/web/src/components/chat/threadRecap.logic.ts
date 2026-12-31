import type { AttentionItem } from "@concordia/client-runtime/state/attention";
import { hideSecretsInProse } from "@concordia/client-runtime/secret-request";
import { workflowOneLine } from "@concordia/client-runtime/workflows";
import type { MessageId, OrchestrationV2ThreadRecap } from "@concordia/contracts";

/** Leaving the window for less than this is a glance elsewhere, not an absence. */
export const MIN_WINDOW_ABSENCE_MS = 60_000;
const MAX_RECAP_LINES = 7;
/** "Done." alone says nothing of what came out. */
const MIN_OPENING_LENGTH = 16;

export type ThreadRecapLine =
  | { readonly kind: "waiting"; readonly item: AttentionItem }
  | { readonly kind: "failed"; readonly failed: NonNullable<OrchestrationV2ThreadRecap["failed"]> }
  | { readonly kind: "tasks"; readonly tasks: NonNullable<OrchestrationV2ThreadRecap["tasks"]> }
  | { readonly kind: "finished"; readonly finished: OrchestrationV2ThreadRecap["finished"] }
  | {
      readonly kind: "pull-requests";
      readonly pullRequests: OrchestrationV2ThreadRecap["pullRequests"];
    }
  | {
      readonly kind: "commits";
      readonly commits: OrchestrationV2ThreadRecap["commits"];
      /** They come on top of the ones that have a line of their own. */
      readonly more: boolean;
    }
  | {
      readonly kind: "commit";
      readonly commit: NonNullable<OrchestrationV2ThreadRecap["commits"]["named"]>[number];
      /** Its place among them; two can read the same and have no hash. */
      readonly place: number;
    }
  | { readonly kind: "working"; readonly messageId: MessageId; readonly text: string }
  | { readonly kind: "files"; readonly files: OrchestrationV2ThreadRecap["files"] };

export interface ThreadRecapResult {
  readonly messageId: MessageId;
  readonly text: string;
  /** What the user had asked for; null when no person started the turn. */
  readonly asked: string | null;
}

/** The lines Claude frames an insight with. */
const INSIGHT_FRAME = /^`?(?:★ Insight )?─{3,}`?$/gm;

/** What the server sends of a reply. Text this long may have been cut inside a word or a link. */
const OPENING_LIMIT = 400;
/** Inline code is matched first and kept, so `<b>` in backticks stays as written. */
const MARKUP_OR_CODE =
  /(`+)(?:.+?)\1(?!`)|<!--[\s\S]*?(?:-->|$)|<\/?(?:a|abbr|b|br|center|code|dd|del|details|div|dl|dt|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|picture|pre|s|samp|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|u|ul|video)(?:\s[^<>]*)?\/?>|\[\^[^\]\s]+\]:?|~~(?=\S)|(?<=\S)~~/gi;
/** Lines that only shape the page: rules, `:::` boxes, link targets, and underlined headings. */
const LAYOUT_LINE =
  /^ {0,3}(?:([-*_])(?:[ \t]*\1){2,}[ \t]*|:::.*|\[[^\]\n]+\]:[ \t]+\S.*|[^\n]*\S[^\n]*\n {0,3}(?:=+|-{2,})[ \t]*)$/gm;
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  nbsp: " ",
};

function withoutPageMarkup(text: string): string {
  return text
    .replace(INSIGHT_FRAME, "")
    .replace(LAYOUT_LINE, "")
    .replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]\s+/gm, "$1")
    .replace(MARKUP_OR_CODE, (match, ticks: string | undefined) => (ticks ? match : ""))
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (match, name: string) => ENTITIES[name] ?? match);
}

/** Drops the word the cut went through, and marks whose other half it took. */
function withoutCutEnd(text: string, limit: number): string {
  const whole = text
    .slice(0, limit)
    .replace(/\S*$/, "")
    .replace(/!?\[([^\]]*)(?:\]\([^)]*)?$/, "$1")
    .replace(/<[^<>]*$/, "")
    .trimEnd();
  const lastLine = whole.slice(whole.lastIndexOf("\n") + 1);
  const open = ["**", "__", "`"].filter((mark) => lastLine.split(mark).length % 2 === 0);
  return open.reduce((line, mark) => {
    const at = line.lastIndexOf(mark);
    return line.slice(0, at) + line.slice(at + mark.length);
  }, whole);
}

function replySource(text: string, limit: number): string {
  return hideSecretsInProse(
    withoutPageMarkup(text.length < limit ? text : withoutCutEnd(text, limit)),
  );
}

/** What a reply says first, as one line of plain text without keys or page markup. */
export function replyOpening(text: string, limit = OPENING_LIMIT): string {
  return openingOf(replySource(text, limit));
}

function openingOf(source: string): string {
  const first = workflowOneLine(source);
  if (first.length >= MIN_OPENING_LENGTH) return first;
  const at = source.indexOf(first);
  return at === -1 ? first : `${first} ${workflowOneLine(source.slice(at + first.length))}`.trim();
}

const BOLD = /\*\*(\S(?:[^\n]*?\S)?)\*\*/g;
/** A whole statement: not a label, a question, or the middle of a sentence. */
const STATEMENT = /^[^\p{Ll}\n][^?\n]*?(?:[.!](?=\s|$)|[。！])/u;

/**
 * What a reply comes down to: the statement it sets in bold in its first paragraph, where agents
 * put the result, or one that opens the second when the first stresses nothing. Otherwise what
 * it says first.
 */
export function replyPoint(text: string, limit = OPENING_LIMIT): string {
  const source = replySource(text, limit);
  const [first = "", second = ""] = source.trim().split(/\n\s*\n/, 2);
  const stressed = [...first.matchAll(BOLD)];
  const bold =
    stressed.length > 0
      ? stressed.map(([, inner]) => inner!)
      : second.startsWith("**")
        ? [...second.matchAll(BOLD)].slice(0, 1).map(([, inner]) => inner!)
        : [];
  for (const inner of bold) {
    const point = STATEMENT.test(inner) ? workflowOneLine(inner) : "";
    if (point.length >= MIN_OPENING_LENGTH) return point;
  }
  return openingOf(source);
}

/** What each finished turn said it did, oldest first. */
export function threadRecapResults(
  recap: OrchestrationV2ThreadRecap,
): ReadonlyArray<ThreadRecapResult> {
  return (recap.finished.results ?? []).flatMap(({ messageId, opening, asked }) => {
    const text = replyPoint(opening);
    return text === ""
      ? []
      : [{ messageId, text, asked: asked === undefined ? null : hideSecretsInProse(asked) }];
  });
}

/** The later of two server times; what the user has seen of a thread by then. */
export function latestSeen(
  visitedAt: string | null | undefined,
  seenHere: string | undefined,
): string | null {
  if (visitedAt == null) return seenHere ?? null;
  return seenHere !== undefined && Date.parse(seenHere) > Date.parse(visitedAt)
    ? seenHere
    : visitedAt;
}

/**
 * The recap's lines, most urgent first; none when nothing happened since. A wait that began
 * before `since` is not news, so on its own it brings up no recap. A question or an approval
 * stands in its own card above the message field, so it is not repeated here.
 */
export function threadRecapLines(
  recap: OrchestrationV2ThreadRecap,
  waiting: AttentionItem | null,
  since: string,
  /** Turns listed with their own result, so they need no count. */
  resultCount: number,
): ReadonlyArray<ThreadRecapLine> {
  const lines: ThreadRecapLine[] = [];
  const working = recap.working === undefined ? "" : replyPoint(recap.working.opening);
  if (recap.working !== undefined && working !== "") {
    lines.push({ kind: "working", messageId: recap.working.messageId, text: working });
  }
  if (recap.failed !== null && waiting?.kind !== "limit") {
    lines.push({ kind: "failed", failed: recap.failed });
  }
  if (recap.tasks !== null) lines.push({ kind: "tasks", tasks: recap.tasks });
  else if (recap.finished.count > resultCount)
    lines.push({ kind: "finished", finished: recap.finished });
  if (recap.pullRequests.length > 0) {
    lines.push({ kind: "pull-requests", pullRequests: recap.pullRequests });
  }
  // The results already say what the commits are about.
  const { subject, sha, messageId } = recap.commits;
  const last = subject === null ? [] : [{ subject, sha, messageId }];
  const named = resultCount === 0 ? (recap.commits.named ?? last) : [];
  lines.push(...named.map((commit, place) => ({ kind: "commit" as const, commit, place })));
  const unnamed = recap.commits.count - named.length;
  const waits =
    waiting !== null &&
    waiting.kind !== "failed" &&
    waiting.kind !== "question" &&
    waiting.kind !== "approval"
      ? waiting
      : null;
  const isNew =
    waits !== null && waits.since !== null && Date.parse(waits.since) > Date.parse(since);
  // How many commits or files there are says nothing on its own.
  if (lines.length === 0 && resultCount === 0 && !isNew) return [];
  if (unnamed > 0) {
    lines.push({
      kind: "commits",
      commits: { ...recap.commits, count: unnamed },
      more: named.length > 0,
    });
  }
  if (recap.files.count > 0) lines.push({ kind: "files", files: recap.files });
  if (waits !== null) lines.unshift({ kind: "waiting", item: waits });
  return lines.slice(0, MAX_RECAP_LINES);
}

/** All a recap tells; null when nothing happened since. */
export function threadRecapContent(
  recap: OrchestrationV2ThreadRecap,
  waiting: AttentionItem | null,
  since: string,
) {
  const results = threadRecapResults(recap);
  const lines = threadRecapLines(recap, waiting, since, results.length);
  return results.length + lines.length === 0 ? null : { results, lines };
}
