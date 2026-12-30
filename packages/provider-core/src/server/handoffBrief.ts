import * as Schema from "effect/Schema";

const BRIEF_LINE_CHARS = 2_000;

const Lines = Schema.Array(Schema.String);
/** What a model wrote about a chat, one fact per line, the most important first. */
export const HandoffBrief = Schema.Struct({
  rules: Lines,
  decisions: Lines,
  work: Lines,
  done: Lines,
  where: Lines,
  how: Lines,
});
export type HandoffBrief = typeof HandoffBrief.Type;

/**
 * Each part with its share of the words. The first four hold what the owner said and keep the room
 * they had before the last two joined, so that commands cannot push a decision out.
 */
export const HANDOFF_BRIEF_PARTS = [
  { key: "rules", title: "Rules and preferences of the owner", words: 280 },
  { key: "decisions", title: "Decisions that still hold, and what was rejected", words: 360 },
  { key: "work", title: "Where the work stands", words: 270 },
  { key: "done", title: "Done, not to be done again", words: 190 },
  { key: "where", title: "Where things are", words: 200 },
  { key: "how", title: "How things are done here, and what went wrong", words: 400 },
] as const satisfies ReadonlyArray<{
  readonly key: keyof HandoffBrief;
  readonly title: string;
  readonly words: number;
}>;
const BRIEF_MAX_WORDS = HANDOFF_BRIEF_PARTS.reduce((sum, { words }) => sum + words, 0);

const wordsOf = (line: string) => line.split(" ").length;
const bytesOf = (line: string) => Buffer.byteLength(JSON.stringify(line)) + 2;

/** The brief within its limits: the part furthest over its share gives up its last line first. */
export function limitHandoffBrief(brief: HandoffBrief, maxBytes = Infinity): HandoffBrief {
  // One line each, so that nothing in a brief can look like another part of the map.
  const parts = Object.fromEntries(
    HANDOFF_BRIEF_PARTS.map(({ key }) => [
      key,
      brief[key].flatMap((line) => {
        const flat = line
          .replace(/\s+/gu, " ")
          .trim()
          .replace(/^[-*•#]+\s+/u, "");
        return flat === "" ? [] : [flat.slice(0, BRIEF_LINE_CHARS).toWellFormed()];
      }),
    ]),
  ) as Record<keyof HandoffBrief, string[]>;
  const sizes = HANDOFF_BRIEF_PARTS.map(({ key, words: share }) => ({
    key,
    share,
    words: parts[key].reduce((sum, line) => sum + wordsOf(line), 0),
    bytes: parts[key].reduce((sum, line) => sum + bytesOf(line), 0),
  }));
  while (
    sizes.reduce((sum, size) => sum + size.words, 0) > BRIEF_MAX_WORDS ||
    sizes.reduce((sum, size) => sum + size.bytes, 0) > maxBytes
  ) {
    const longest = sizes.reduce((most, size) =>
      size.bytes / size.share > most.bytes / most.share ? size : most,
    );
    const line = parts[longest.key].pop();
    if (line === undefined) break;
    longest.words -= wordsOf(line);
    longest.bytes -= bytesOf(line);
  }
  return parts;
}

export const isEmptyBrief = (brief: HandoffBrief) =>
  HANDOFF_BRIEF_PARTS.every(({ key }) => brief[key].length === 0);

/** The brief as text, for the map and for the model that writes the next one. */
export const handoffBriefLines = (brief: HandoffBrief): ReadonlyArray<string> =>
  HANDOFF_BRIEF_PARTS.flatMap(({ key, title }) =>
    brief[key].length === 0 ? [] : [`${title}:`, ...brief[key].map((line) => `- ${line}`)],
  );
