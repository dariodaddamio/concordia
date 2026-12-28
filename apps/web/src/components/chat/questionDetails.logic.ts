import type {
  OrchestrationV2QuestionEvidence,
  OrchestrationV2UserInputQuestion,
} from "@concordia/contracts";

type Option = OrchestrationV2UserInputQuestion["options"][number];
type OptionEvidence = NonNullable<OrchestrationV2QuestionEvidence["options"]>[number];

/** About two lines of the question box. */
const SHORT_OPTION = 140;

/** What an option says about itself, the shortest account first and nothing twice. */
export const optionTexts = (
  option: Option,
  evidence: OptionEvidence | undefined,
): ReadonlyArray<string> => [
  ...new Set(
    [option.description, evidence?.meaning, evidence?.changes]
      .map((text) => text?.trim())
      .filter((text): text is string => Boolean(text && text !== option.label)),
  ),
];

/** The whole sentences of `text` that fit in `limit`, and always its first one. */
function openingSentences(text: string, limit: number, locale: string): string {
  let end = 0;
  for (const { index, segment } of new Intl.Segmenter(locale, {
    granularity: "sentence",
  }).segment(text)) {
    if (end > 0 && index + segment.trimEnd().length > limit) break;
    end = index + segment.length;
  }
  return text.slice(0, end).trimEnd();
}

/** What the box says of an option: all of it where that is short or `unfolded`, else its start. */
export const shownOptionTexts = (
  texts: ReadonlyArray<string>,
  unfolded: boolean,
  locale: string,
): ReadonlyArray<string> => {
  const all = texts.join(" ");
  if (all.length <= SHORT_OPTION) return all ? [all] : [];
  if (unfolded) return texts;
  const first = texts[0] ?? "";
  return [first.length > SHORT_OPTION ? openingSentences(first, 100, locale) : first];
};

/**
 * Whether a question brings something to look at, which goes beside the chat. Its answers and its
 * reason stay in the box: shown in both places they read as two questions.
 */
export const questionHasDetails = (question: OrchestrationV2UserInputQuestion): boolean =>
  Boolean(question.evidence?.blocks?.length);
