import type {
  MessageId,
  OrchestrationV2HandoffMapFacts,
  OrchestrationV2TurnItem,
  TurnItemId,
} from "@concordia/contracts";
import { questionAnswerEntries } from "@concordia/shared/questionAnswers";

export type HandoffQuestion = NonNullable<OrchestrationV2HandoffMapFacts["questions"]>[number];

const QUESTION_CHARS = 300;
const PIECE_CHARS = 240;
/** A card and its answer stand only here, so they are whole unless somebody pasted something. */
const CARD_QUESTION_CHARS = 1_500;
const CARD_ANSWER_CHARS = 3_900;
/** A longer message stands among the messages, or only its beginning stands here. */
const ANSWER_CHARS = 300;
const ANSWER_PIECE_CHARS = 160;
/** Without a question mark only a short sentence is taken for a question. */
const UNMARKED_CHARS = 200;
const QUESTIONS_IN_MESSAGE = 12;
/** How many sentences before its end a reply may still ask something. */
const LAST_SENTENCES = 3;

/** What a text quotes: code, block quotes, addresses and words in quotation marks. */
const QUOTED =
  /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|^[ \t]*>.*$|\]\([^)\s]*\)|\b[a-z][a-z\d+.-]*:\/\/\S*[^\s?!.,;:)]|"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]|«[^»\n]*»|「[^」\n]*」|『[^』\n]*』/gimu;
/** Same length, so that a place in the result is a place in the text. */
const withoutQuotes = (text: string) =>
  text.replace(QUOTED, (quote) => quote.replace(/[^\n]/gu, (char) => "\uFFFC".repeat(char.length)));

const SENTENCE_END =
  /[.!?؟…‽⁇⁈⁉]+["')\]*_”»]*(?=\s|$)|[。！？｡]+[」』）]*|(?<=\p{Script=Greek})[;\u037E](?=\s|$)/gu;
const ABBREVIATION = /(?:^|[\s(])(?:(?:\p{L}\.)+|etc\.|vs\.|ca\.|bzw\.|usw\.)$/iu;
const LINE_START = /^(?:\s|#{1,6}\s|[-*+>]\s|\d+[.)]\s)+/u;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)]|\p{L}[.)])\s/u;
const ENDS_AS_QUESTION =
  /(?:[?？؟‽⁇⁈⁉]|(?<=\p{Script=Greek})[;\u037E])["')\]*_”»」』）!！?？.…\s]*$/u;

interface Sentence {
  readonly start: number;
  readonly end: number;
  readonly marked: boolean;
}

/** The sentences of a text, with whether each one ends in a question mark of its own. */
function sentencesIn(text: string): ReadonlyArray<Sentence> {
  const bare = withoutQuotes(text);
  const found: Sentence[] = [];
  const add = (from: number, end: number) => {
    const part = bare.slice(from, end);
    const start = from + (LINE_START.exec(part)?.[0].length ?? 0);
    if (!/[\p{L}\p{N}]/u.test(text.slice(start, end))) return;
    if (/^[\uFFFC\s]*$/u.test(bare.slice(start, end))) return;
    found.push({ start, end, marked: ENDS_AS_QUESTION.test(part) || /՞/u.test(part) });
  };
  let lineStart = 0;
  for (const line of bare.split("\n")) {
    let from = 0;
    for (const match of line.matchAll(SENTENCE_END)) {
      const end = match.index + match[0].length;
      if (match[0] === "." && ABBREVIATION.test(line.slice(from, end))) continue;
      add(lineStart + from, lineStart + end);
      from = end;
    }
    add(lineStart + from, lineStart + line.length);
    lineStart += line.length + 1;
  }
  return found;
}

/**
 * How a question begins in the languages of the app, for people who leave the mark out. Words that
 * open other sentences as often ("when", "como", "jak") need a verb after them or are left out.
 */
const QUESTION_START = new RegExp(
  `^(?:(?:and|so|but|also|ok|okay|hey|und|aber|also|y|pero|et|mais|e|mas|i|a|ale|och|men|а|и|но)[\\s,]+)*(?:${[
    "(?:why|whose|whom)\\b|how(?!ever|\\s+(?:i|we|you|they)\\b)\\b|what(?!ever|\\s+(?:i|we|you|he|she|they)\\b)\\b|who(?!ever)\\b|which(?!\\s+(?:means|is why)\\b)\\b|(?:when|where)(?:'s|\\s+(?:is|are|was|were|will|do|does|did|can|should|would))\\b|(?:is|are|was|were|does|did|has|should|could|can|will|would)\\s+(?:i|we|it|this|that|these|those|there|they|he|she|the)\\b|(?:do|have)\\s+(?:i|we|they)\\b|(?:do|did|have|are|were)\\s+you\\b",
    "(?:warum|wieso|weshalb|wozu|woher|wohin|womit|wof(?:ü|ue)r|wieviele?|welche[rsmn]?)\\b|(?:was|wie|wo|wer|wann)(?!\\s+(?:ich|du|wir|ihr|mir|mich|uns|besprochen|gesagt|immer|gehabt|oben|vorher)\\b)(?=\\s)|(?:ist|sind|war|hat|haben|kann|k(?:ö|oe)nnen|soll|sollen|muss|gibt|geht)\\s+(?:es|das|die|der|ich|wir|man)\\b",
    "¿|(?:por qu[eé]|qué|cómo|cuándo|dónde|quién(?:es)?|cuál(?:es)?|cuánt[oa]s?)(?=\\s)",
    "(?:pourquoi|comment|où|combien|quand est-ce|est-ce qu|qu'est-ce|quel(?:le)?s?)",
    "(?:por que|o que|onde|quem|qual|quais|quant[oa]s?)(?=\\s)",
    "(?:dlaczego|czemu|czy|kiedy|gdzie|kto|który|która|które|ile)(?=\\s)",
    "(?:varför|hur|vad|vem|vilken|vilket|vilka)(?=\\s)",
    "(?:почему|зачем|когда|где|кто|какой|какая|какое|какие|сколько)(?=\\s)",
    "为什么|為什麼|怎么|怎麼|什么|谁|哪|多少|なぜ|どうして|どう|何|いつ|どこ|誰|だれ|どれ|どの|왜|어떻게|무엇|뭐|언제|어디|누가|누구",
  ].join("|")})`,
  "iu",
);
const QUESTION_END =
  /(?:吗|呢|ですか|ますか|でしょうか|ましたか|かな|나요|까요|습니까|ㅂ니까|인가요)[。.\s]*$/u;

const flat = (text: string) => text.replace(/\s+/gu, " ").trim();
const head = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 3).toWellFormed()}...`;
/** A question stands at the end of its sentence, so a long one loses its beginning. */
const shortQuestion = (text: string) => {
  const line = flat(text);
  return line.length <= QUESTION_CHARS
    ? line
    : `...${line.slice(3 - QUESTION_CHARS).toWellFormed()}`;
};

/** What a person asks in a message, word for word. The text has its credentials hidden already. */
function questionsIn(text: string): ReadonlyArray<string> {
  const sentences = sentencesIn(text);
  const marked = sentences.filter((sentence) => sentence.marked);
  const asked =
    marked.length > 0
      ? marked
      : sentences
          .filter(({ start, end }) => {
            const said = text.slice(start, end).replaceAll("’", "'");
            return (
              said.length <= UNMARKED_CHARS &&
              (QUESTION_START.test(said) || QUESTION_END.test(said))
            );
          })
          .slice(0, 1);
  return asked
    .slice(-QUESTIONS_IN_MESSAGE)
    .map(({ start, end }) => shortQuestion(text.slice(start, end)));
}

/** What a reply asks in its last words, with the choices listed below it. */
function questionAtEnd(reply: string): string | undefined {
  const text = reply.trimEnd();
  const lines = text.split("\n");
  let kept = lines.length;
  while (kept > 1 && (LIST_ITEM.test(lines[kept - 1]!) || lines[kept - 1]!.trim() === "")) kept--;
  const beforeList = lines.slice(0, kept).join("\n");
  const ask = (part: string) => {
    const last = sentencesIn(part).slice(-LAST_SENTENCES);
    const from = last.find((sentence) => sentence.marked);
    return from === undefined
      ? undefined
      : { start: from.start, end: last.findLast((sentence) => sentence.marked)!.end };
  };
  const above = kept < lines.length ? ask(beforeList) : undefined;
  // Only a question right above a list is about its choices.
  if (above !== undefined && beforeList.slice(above.end).trim() === "") {
    const question = flat(text.slice(above.start, above.end));
    return head(`${question} ${flat(text.slice(above.end))}`, QUESTION_CHARS + PIECE_CHARS);
  }
  const at = ask(text);
  return at === undefined ? undefined : shortQuestion(text.slice(at.start, at.end));
}

const FILLER = new Set(
  "a the so and but also ok okay hey please pls again now yet still really just und aber also bitte nochmal noch jetzt denn schon y pero por favor ahora ya otra vez et mais encore maintenant déjà e mas agora já de novo ale proszę teraz już jeszcze och men snälla nu än igen а и но же пожалуйста сейчас уже ещё еще снова".split(
    " ",
  ),
);
const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** Equal for two questions that differ only in filler words, case and punctuation. */
const questionKey = (question: string) => {
  const words = wordsIn(question);
  const telling = words.filter((word) => !FILLER.has(word));
  return (telling.length === 0 ? words : telling).join(" ");
};

const SMALL_TALK = new Set(
  "eta done finished ready status update updates news progress any ok okay k thanks thank you thx ty hi hey hello great good nice cool perfect continue go on still there and so yet now fertig bereit danke dir hallo weiter gut super prima stand listo gracias hola sigue bien vale fini prêt merci salut continue super pronto obrigado obrigada olá oi bom gotowe dzięki cześć dalej klart klar tack hej fortsätt bra готово спасибо привет дальше хорошо 好的 谢谢 好了吗 完成了吗 ありがとう ありがとうございます 完了 できた 고마워 감사합니다 완료 다 됐어 됐어".split(
    " ",
  ),
);
/** Words that keep a chat going and tell a successor nothing. */
export const isSmallTalk = (text: string) => {
  const words = wordsIn(text);
  return words.length <= 5 && words.every((word) => SMALL_TALK.has(word));
};

const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}ー]/u;
const termsOf = (text: string) =>
  new Set(
    wordsIn(text).flatMap((word) => {
      if (!UNSPACED.test(word)) return word.length > 2 || /\p{N}/u.test(word) ? [word] : [];
      const letters = Array.from(word);
      return letters.slice(1).map((letter, index) => letters[index]! + letter);
    }),
  );

/** They repeat the words of a question without answering it. */
const HEADING_OR_TABLE = /^[ \t]*(?:#{1,6}[ \t]|\|).*$/gmu;

/**
 * The sentence of a reply that shares the rarest words with the question, else its first one. A
 * short first sentence such as "No." goes with it, because it may be the whole answer.
 */
function pieceOfReply(reply: string, question: string, plain: (text: string) => string): string {
  const prose = plain(reply.replace(HEADING_OR_TABLE, ""));
  const spoken = sentencesIn(prose)
    .filter((sentence) => !sentence.marked)
    .map(({ start, end }) => flat(prose.slice(start, end)));
  const first = spoken[0];
  if (first === undefined) return head(flat(plain(reply)), PIECE_CHARS);
  const asked = termsOf(question);
  const shared = spoken.map((sentence) => [...termsOf(sentence)].filter((term) => asked.has(term)));
  const uses = new Map<string, number>();
  for (const terms of shared) for (const term of terms) uses.set(term, (uses.get(term) ?? 0) + 1);
  let best = 0;
  let most = 0;
  for (const [index, terms] of shared.entries()) {
    const score = terms.reduce((sum, term) => sum + 1 / uses.get(term)!, 0);
    if (score > most) [best, most] = [index, score];
  }
  const piece = spoken[best]!;
  const lead = best > 0 && first.length <= 20 ? `${first}${best === 1 ? " " : " ... "}` : "";
  return head(`${lead}${piece}`, PIECE_CHARS);
}

/** An older question that was asked again is told once, where it was asked last. */
function withoutRepeats(questions: ReadonlyArray<HandoffQuestion>): ReadonlyArray<HandoffQuestion> {
  const later = new Map<string, HandoffQuestion>();
  const first = new Map<string, number>();
  const kept: HandoffQuestion[] = [];
  for (const question of questions.toReversed()) {
    const key = `${question.asked}:${questionKey(question.question)}`;
    const newer = later.get(key);
    // A card may ask "Which one?" about two things, so only an answer replaces the other card.
    const repeated =
      newer !== undefined &&
      (question.asked === "owner" ||
        (question.asked === "card" &&
          (question.open !== undefined || question.answer === newer.answer)));
    if (repeated) {
      if (question.asked === "owner" && question.turn !== null && question.turn !== newer.turn)
        first.set(key, question.turn);
      continue;
    }
    later.set(key, newer ?? question);
    kept.push(question);
  }
  return kept.toReversed().map((question) => {
    const since = first.get(`${question.asked}:${questionKey(question.question)}`);
    return question.asked === "owner" && since !== undefined ? { ...question, since } : question;
  });
}

type UserMessage = Extract<OrchestrationV2TurnItem, { type: "user_message" }>;
type Card = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;

interface OwnerMessage {
  readonly item: UserMessage;
  /** The card it answers or asks back about. */
  readonly requestId: string | undefined;
  /** What the owner said, with credentials hidden and chips as their label. */
  readonly spoken: string;
  /** Nothing of it is missing from `spoken`, not even who sent it. */
  readonly plainly: boolean;
}

/** What both sides asked and what was said to it, oldest first. */
export function chatQuestions(input: {
  readonly items: ReadonlyArray<OrchestrationV2TurnItem | { readonly skipped: true }>;
  readonly messages: ReadonlyMap<TurnItemId, OwnerMessage>;
  /** Off in a delegated chat, where only the cards were asked of a person. */
  readonly ownerSpeaks: boolean;
  readonly turnOf: (item: OrchestrationV2TurnItem) => number | null;
  /** The last reply of the turn a message belongs to, and how the turn ended if not well. */
  readonly replyTo: (item: UserMessage) => {
    readonly item: OrchestrationV2TurnItem | undefined;
    readonly status: string | undefined;
  };
  /** The final replies that were read, with their credentials hidden. */
  readonly replies: ReadonlyMap<TurnItemId, { readonly text: string; readonly cut: boolean }>;
  /** The end of a long reply, with its credentials hidden. */
  readonly endOf: (text: string) => string;
  /** One line of a text, with its credentials hidden. */
  readonly line: (text: string, max: number) => string;
  readonly plain: (text: string) => string;
}): ReadonlyArray<HandoffQuestion> {
  const questions: HandoffQuestion[] = [];
  const placeOf = (item: OrchestrationV2TurnItem) => ({
    turn: input.turnOf(item),
    threadId: item.threadId,
    itemId: item.id,
  });
  const answerIn = ({ item, spoken, plainly }: OwnerMessage) => {
    const whole = plainly && spoken.length <= ANSWER_CHARS && !spoken.includes("\n");
    return {
      answer: whole ? spoken : head(flat(spoken), ANSWER_PIECE_CHARS),
      answerItemId: item.id,
      ...(whole ? { whole: true as const } : {}),
    };
  };
  const cardMessages = new Map<string, OwnerMessage>();
  for (const message of input.messages.values())
    if (message.requestId !== undefined) cardMessages.set(message.requestId, message);

  const askCard = (item: Card) => {
    // An open one for later stands under the open items, and nobody needs one that was put away.
    if (item.later !== undefined) return;
    const message = cardMessages.get(item.requestId);
    const ask = (question: string, answer: Partial<HandoffQuestion>) =>
      questions.push({
        ...placeOf(item),
        asked: "card",
        question: input.line(question, CARD_QUESTION_CHARS),
        ...answer,
      });
    if (item.questionAnswer === undefined) {
      for (const { question, options } of item.questions) {
        const labels = options.map((option) => option.label).join(" / ");
        ask(
          labels === "" ? question : `${question} (${labels})`,
          // A question back closes the card without an answer to it.
          message === undefined ? { open: "no answer" } : answerIn(message),
        );
      }
      return;
    }
    for (const entry of questionAnswerEntries(item.questionAnswer, item.questions)) {
      const files = entry.attachments.map((attachment) => attachment.name).join(", ");
      const answer = entry.skipped
        ? "left open on purpose"
        : entry.text.trim() || files || "none of the options";
      const shown = input.line(answer, CARD_ANSWER_CHARS);
      const whole = answer.length <= CARD_ANSWER_CHARS;
      ask(entry.question ?? "a question", {
        answer: shown,
        ...(message === undefined
          ? {}
          : { answerItemId: message.item.id, ...(whole ? { whole: true as const } : {}) }),
      });
    }
  };

  const askOwner = ({ item, spoken }: OwnerMessage) => {
    const reply = input.replyTo(item);
    const read = reply.item === undefined ? undefined : input.replies.get(reply.item.id);
    for (const question of questionsIn(spoken)) {
      const answer = (): Partial<HandoffQuestion> => {
        if (reply.status !== undefined) return { open: `turn ${reply.status}` };
        if (reply.item === undefined) return { open: "no reply" };
        const text =
          reply.item.type === "proposed_plan"
            ? "a proposed plan"
            : read && pieceOfReply(read.text, question, input.plain);
        return {
          answerItemId: reply.item.id,
          ...(text === undefined ? {} : { answer: text }),
        };
      };
      questions.push({
        ...placeOf(item),
        messageId: item.messageId,
        asked: "owner",
        question,
        ...(isSmallTalk(question) ? { smallTalk: true as const } : {}),
        ...answer(),
      });
    }
  };

  let waiting: Array<{ readonly item: OrchestrationV2TurnItem; readonly question: string }> = [];
  const closeReplies = (answer: Partial<HandoffQuestion>) => {
    const last = waiting.at(-1);
    if (last === undefined) return;
    questions.push({
      ...placeOf(last.item),
      asked: "reply",
      question: waiting.map(({ question }) => question).join(" / "),
      ...answer,
    });
    waiting = [];
  };
  for (const item of input.items) {
    if ("skipped" in item) continue;
    if (item.type === "user_input_request") askCard(item);
    if (!input.ownerSpeaks) continue;
    if (item.type === "user_message") {
      const message = input.messages.get(item.id);
      // What answers a card stands with it.
      if (message === undefined || message.requestId !== undefined) continue;
      closeReplies(answerIn(message));
      askOwner(message);
    } else if (item.type === "assistant_message") {
      const read = input.replies.get(item.id);
      if (read === undefined) continue;
      const question = questionAtEnd(input.plain(read.cut ? input.endOf(item.text) : read.text));
      if (question !== undefined) waiting.push({ item, question });
    }
  }
  closeReplies({ open: "no answer yet; the message after this map may be one" });
  return withoutRepeats(questions);
}

/** An entry of the chat's board. Agents write it, so it holds what they thought worth noting. */
export interface HandoffMapBoardEntry {
  readonly id: string;
  readonly kind: "question" | "decision";
  readonly turn: number | null;
  readonly text: string;
  readonly open: boolean;
  readonly answer?: string;
  /** The owner's message that asked it. */
  readonly askedIn?: MessageId;
}

/** One line of the section, before it is known how much of it fits. */
export interface QuestionLine {
  readonly turn: number | null;
  readonly open: boolean;
  /** What the owner said or decided goes before what an agent replied. */
  readonly weight: 0 | 1 | 2;
  readonly question?: HandoffQuestion;
  readonly text: string;
  /** For a question whose answer the map quotes elsewhere: the line without it. */
  readonly pointing?: string;
}

const boardEntryOf = (question: HandoffQuestion, all: ReadonlyArray<HandoffQuestion>) => {
  const key = questionKey(question.question);
  const alone = all.filter((other) => other.messageId === question.messageId).length === 1;
  return (entry: HandoffMapBoardEntry) =>
    entry.kind === "question" &&
    (questionKey(entry.text) === key ||
      (entry.askedIn !== undefined && entry.askedIn === question.messageId && alone));
};

const turnOf = (turn: number | null) => (turn === null ? "earlier" : `t${turn}`);

/** Every question as a line, the newest first. A board entry about a typed question joins it. */
export function questionLines(
  questions: ReadonlyArray<HandoffQuestion>,
  board: ReadonlyArray<HandoffMapBoardEntry>,
  readItem: (question: HandoffQuestion) => string,
): ReadonlyArray<QuestionLine> {
  const typed = questions.filter((question) => question.asked === "owner");
  const cards = new Set(
    questions.filter(({ asked }) => asked === "card").map((card) => questionKey(card.question)),
  );
  const joined = new Set<HandoffMapBoardEntry>();
  const lines: QuestionLine[] = questions.toReversed().map((question): QuestionLine => {
    const { asked, turn, answer, open } = question;
    const when = `- ${turnOf(turn)}${question.since === undefined ? "" : ` (first t${question.since})`}`;
    const weight = question.smallTalk === true ? 0 : asked === "owner" ? 1 : 2;
    if (asked === "owner") {
      const start = `${when} owner asked: ${question.question}`;
      const noted = board.find(boardEntryOf(question, typed));
      if (noted !== undefined) joined.add(noted);
      if (noted !== undefined && !noted.open)
        return {
          turn,
          open: false,
          weight: 2,
          question,
          text: `${start} -> question_board id ${noted.id}: ${noted.answer ?? "marked as answered"}`,
        };
      if (open !== undefined)
        return { turn, open: true, weight, question, text: `${start} [${open}]` };
      const onBoard = noted === undefined ? "" : ` [open, question_board id ${noted.id}]`;
      return {
        turn,
        open: noted !== undefined,
        weight,
        question,
        text: `${start}${onBoard} -> reply: ${answer ?? `not read for this map; ${readItem(question)}`}`,
        pointing: `${start}${onBoard} -> reply:`,
      };
    }
    const start = `${when} agent asked${asked === "reply" ? " in its reply" : ""}: ${question.question}`;
    if (open !== undefined)
      return { turn, open: true, weight, question, text: `${start} [${open}]` };
    const by = asked === "reply" ? "owner's next message" : "owner";
    const cut = asked === "card" && answer?.endsWith("...") ? ` [cut; ${readItem(question)}]` : "";
    return {
      turn,
      open: false,
      weight,
      question,
      text: `${start} -> ${by}: ${answer ?? ""}${cut}`,
      pointing: `${start} -> ${by}:`,
    };
  });
  for (const entry of board) {
    if (joined.has(entry) || cards.has(questionKey(entry.text))) continue;
    const line: QuestionLine = {
      turn: entry.turn,
      open: entry.open,
      weight: 2,
      text: `- ${entry.turn === null ? "" : `t${entry.turn} `}${entry.kind === "decision" ? "decided" : "owner asked"} (question_board id ${entry.id}): ${entry.text}${entry.answer === undefined ? "" : ` -> ${entry.answer}`}${entry.open ? " [no answer]" : ""}`,
    };
    const at =
      entry.turn === null
        ? -1
        : lines.findIndex((other) => other.turn !== null && other.turn <= entry.turn!);
    if (at === -1) lines.push(line);
    else lines.splice(at, 0, line);
  }
  return lines;
}

/** Share of the room for open questions, and then for what the owner said, before the rest. */
const FIRST_SHARE = 0.6;

/** The lines that fit into `max` bytes, in their order. */
export function takeQuestions(
  lines: ReadonlyArray<QuestionLine>,
  max: number,
): ReadonlyArray<QuestionLine> {
  const taken = new Set<QuestionLine>();
  let bytes = 0;
  const take = (group: ReadonlyArray<QuestionLine>, room: number) => {
    for (const line of group) {
      const size = Buffer.byteLength(line.text) + 1;
      if (taken.has(line)) continue;
      if (bytes + size > room) break;
      bytes += size;
      taken.add(line);
    }
  };
  const telling = lines.filter((line) => line.weight > 0);
  const open = telling.filter((line) => line.open);
  const owner = telling.filter((line) => line.weight === 2);
  take(open, max * FIRST_SHARE);
  take(owner, bytes + (max - bytes) * FIRST_SHARE);
  take(telling, max);
  for (const group of [open, owner, telling, lines]) take(group, max);
  return lines.filter((line) => taken.has(line));
}
