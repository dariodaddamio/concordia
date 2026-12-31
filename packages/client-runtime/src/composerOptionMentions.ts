/**
 * `@Option 2` in the answer to a question names one of its options. The agent reads it, so it is
 * the same words in every language.
 */
export const formatOptionMention = (position: number): string => `@Option ${position}`;

export interface OptionMentionOccurrence {
  /** Counted from 1, as the options are shown. */
  readonly position: number;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

const OPTION_MENTION = /(?<![^\s([{"'“‘])@Option (\d{1,2})(?![\p{L}\p{N}_])/giu;

export function collectOptionMentions(text: string): OptionMentionOccurrence[] {
  return Array.from(text.matchAll(OPTION_MENTION), (match) => ({
    position: Number(match[1]),
    source: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

const OPTION_QUERY = /(?<![^\s([{"'“‘])@(Option ?\d{0,2})$/iu;

/** An option's name holds a space, where every other `@` entry being typed ends. */
export function detectOptionQuery(text: string, cursor: number) {
  const match = OPTION_QUERY.exec(text.slice(0, cursor));
  if (!match) return null;
  return {
    kind: "path" as const,
    query: match[1]!,
    rangeStart: match.index,
    rangeEnd: cursor,
  };
}

/** The options an `@` entry being typed can mean: by position, by "Option 2", or by name. */
export function matchOptionMentions<Option extends { readonly label: string }>(
  options: ReadonlyArray<Option>,
  query: string,
): ReadonlyArray<{ readonly position: number; readonly option: Option }> {
  const wanted = query.trim().toLowerCase().replace(/\s+/g, " ");
  return options
    .map((option, index) => ({ option, position: index + 1 }))
    .filter(
      ({ option, position }) =>
        String(position).startsWith(wanted) ||
        `option ${position}`.startsWith(wanted) ||
        `option${position}`.startsWith(wanted) ||
        option.label.toLowerCase().includes(wanted),
    );
}

/**
 * The text with each option's name beside its mention. Numbers are only how the card counts, so an
 * agent could not tell which option is meant. Text that has the names already stays as it is.
 */
export function nameMentionedOptions(
  text: string,
  options: ReadonlyArray<{ readonly label: string }>,
): string {
  let named = "";
  let from = 0;
  for (const { position, start, end } of collectOptionMentions(text)) {
    const option = options[position - 1];
    // A label can hold a mention itself, which is part of the name.
    if (option === undefined || start < from) continue;
    const name = ` (“${option.label}”)`;
    named += text.slice(from, end) + name;
    from = text.startsWith(name, end) ? end + name.length : end;
  }
  return named + text.slice(from);
}
