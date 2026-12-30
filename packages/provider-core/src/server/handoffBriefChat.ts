import type { OrchestrationV2Run, OrchestrationV2TurnItem, RunId } from "@concordia/contracts";
import { replaceComposerContextReferences } from "@concordia/shared/composerContextReferences";
import { printsSecrets, redactCommandText, redactKeys } from "@concordia/shared/redactText";

import { headOf, type MapItem, sideEffectOf, starterOf, tailOf } from "./handoffMap.ts";

/** Messages of the session that ends, its commands included. */
const SESSION_CHARS = 200_000;
/** What messages may take of that, so that commands always have some room. */
const SESSION_MESSAGE_CHARS = 150_000;
const EARLIER_CHARS = 80_000;
/** One pasted log must not push the rest of the chat out. */
const MESSAGE_CHARS = 10_000;
/** Before the session the owner's words count, and the replies only say what they were about. */
const EARLIER_REPLY_CHARS = 1_500;
const COMMAND_HEAD = 450;
const OUTPUT_TAIL = 350;
/** Enough of a long command to see a credential whole before the cut. */
const COMMAND_READ = 4_000;

interface Entry {
  readonly item: number;
  readonly text: string;
}

/**
 * What the model that writes a brief reads: the messages of both sides, the owner's answers, and
 * the commands of the session with the end of their output. Each entry names its author, and no
 * text inside one can pass for the start of another.
 */
export function handoffBriefChat(input: {
  readonly items: ReadonlyArray<MapItem>;
  readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal">>;
  /** The first turn of the session that ends; all turns when absent. */
  readonly sessionFrom?: number | undefined;
  /** What the owner answered or decided in a run, one line each. */
  readonly answers: ReadonlyMap<RunId, ReadonlyArray<string>>;
  readonly redact: (text: string) => string;
}): string {
  const ordinals = new Map(input.runs.map((run) => [run.id, run.ordinal]));
  const kept: Entry[] = [];
  /** Adds entries, the newest first, until one does not fit. Returns the room that is left. */
  const take = (room: number, entries: Iterable<Entry>) => {
    for (const entry of entries) {
      if (entry.text.length + 2 > room) return room;
      room -= entry.text.length + 2;
      kept.push(entry);
    }
    return room;
  };
  const entryOf = (item: number, label: string, text: string): ReadonlyArray<Entry> => {
    const safe = text.trim();
    return safe === ""
      ? []
      : [
          {
            item,
            text: `[${label}]\n${safe
              .replace(/^\[(?=turn |earlier)/gmu, "[ ")
              .replace(/<(?=\/?(?:chat|earlier_brief)>)/gu, "< ")}`,
          },
        ];
  };
  const turnOf = (item: OrchestrationV2TurnItem) =>
    item.runId === null ? undefined : ordinals.get(item.runId);
  const nameOf = (item: OrchestrationV2TurnItem) => {
    const turn = turnOf(item);
    return turn === undefined ? "earlier" : `turn ${turn}`;
  };
  const session: Array<readonly [number, OrchestrationV2TurnItem]> = [];
  const earlier: Array<readonly [number, OrchestrationV2TurnItem]> = [];
  for (const [index, item] of [...input.items.entries()].toReversed()) {
    if ("skipped" in item) continue;
    const from = input.sessionFrom;
    const inSession = from === undefined || (turnOf(item) ?? -Infinity) >= from;
    (inSession ? session : earlier).push([index, item]);
  }
  const redact = (text: string) => redactKeys(input.redact(text));

  const answered = new Set<RunId>();
  function* messages(items: typeof session, inSession: boolean): Generator<Entry> {
    for (const [index, item] of items) {
      // Read backwards, so the answers of a turn stand at its end.
      if (item.runId !== null && !answered.has(item.runId)) {
        answered.add(item.runId);
        const lines = input.answers.get(item.runId) ?? [];
        yield* entryOf(
          index + 0.5,
          `${nameOf(item)}, questions and the owner's answers`,
          redact(lines.join("\n")),
        );
      }
      if (inSession && item.type === "command_execution") continue;
      const entry = briefEntry(item);
      if (entry === undefined) continue;
      const max = inSession || entry.by === "owner" ? MESSAGE_CHARS : EARLIER_REPLY_CHARS;
      const safe = (
        item.type === "command_execution"
          ? redactCommandText(input.redact(entry.text))
          : redact(entry.text)
      ).trim();
      yield* entryOf(
        index,
        `${nameOf(item)}, ${entry.by}`,
        safe.length > max
          ? `${headOf(safe, max * 0.7)}\n[... ${safe.length - max} characters left out ...]\n${tailOf(safe, max * 0.3)}`
          : safe,
      );
    }
  }
  function* commands(): Generator<Entry> {
    for (const [index, item] of session)
      if (item.type === "command_execution")
        yield* entryOf(index, ...commandEntry(item, nameOf(item), input.redact));
  }

  const left = take(SESSION_MESSAGE_CHARS, messages(session, true));
  const unused = take(SESSION_CHARS - SESSION_MESSAGE_CHARS + left, commands());
  // Earlier messages can borrow unused space from the current session.
  const earlierRoom = Math.min(Math.max(EARLIER_CHARS, left), EARLIER_CHARS + unused);
  take(earlierRoom, messages(earlier, false));
  return kept
    .toSorted((one, other) => one.item - other.item)
    .map(({ text }) => text)
    .join("\n\n");
}

function commandEntry(
  item: Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
  turn: string,
  redact: (text: string) => string,
): readonly [label: string, text: string] {
  const command = item.input.slice(0, COMMAND_READ);
  const kind = sideEffectOf(item.input);
  const result = item.exitCode == null ? item.status : `exit code ${item.exitCode}`;
  const output = printsSecrets(item.input)
    ? "[output withheld]"
    : tailOf(redactCommandText(redact(item.output ?? "")).trim(), OUTPUT_TAIL);
  return [
    `${turn}, command, ${result}${kind === undefined ? "" : `, ${kind}`}`,
    [
      `$ ${headOf(redactCommandText(redact(command)), COMMAND_HEAD)}`,
      ...(output === "" ? [] : [`output, not the owner's words: ${output}`]),
    ].join("\n"),
  ];
}

function briefEntry(
  item: OrchestrationV2TurnItem,
): { readonly by: string; readonly text: string } | undefined {
  switch (item.type) {
    case "user_message": {
      if (item.idleCompaction !== undefined) return undefined;
      const starter = starterOf(item);
      return {
        by: starter === undefined ? "owner" : `${starter}, not the owner`,
        text: replaceComposerContextReferences(item.text, (reference) =>
          reference.image ? "[picture]" : `[${reference.label}]`,
        ).replace(/!\[[^\]\n]*\]\([^)\n]*\)/gu, "[picture]"),
      };
    }
    case "assistant_message":
      return { by: "agent", text: item.text };
    case "proposed_plan":
      return { by: "agent, a plan", text: item.markdown };
    case "command_execution": {
      const kind = sideEffectOf(item.input);
      if (kind === undefined) return undefined;
      const failed = item.status !== "completed" || (item.exitCode ?? 0) !== 0;
      return {
        by: `command that ${failed ? `did not finish (${kind})` : `ran (${kind})`}`,
        text: item.input,
      };
    }
    default:
      return undefined;
  }
}
