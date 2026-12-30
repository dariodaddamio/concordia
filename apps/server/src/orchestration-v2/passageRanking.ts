/** Terms and ranking for a search inside one chat. No SQL, no Effect. */

const PIECE_STEP = 900;
const PIECE_CHARS = 1_100;

const K1 = 1.2;
const B = 0.75;
const RECENCY_BONUS = 0.5;
const RECENCY_HALF_LIFE_TURNS = 20;
const REPEATED_SHARE = 0.7;
/** Words of the chat that only contain a word of the query, or are contained in it. */
const PART_WEIGHT = 0.4;
const PART_MIN_CHARS = 5;

/** Scripts written without spaces between words, or, like Korean, with endings glued to them. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー々]+/gu;
const SEPARATORS = /[\s"'`´()[\]{}<>,;|=!?*…“”„«»‘’،؛؟،。、！？：；「」『』（）【】·•—–]+/u;
const EDGES = /^[./\\:@~$%&-]+|[./\\:@~$%&-]+$/gu;
/** Marks on letters of these scripts are left out in writing; elsewhere, as in Hindi, they are vowels. */
const OPTIONAL_MARKS =
  /(?<=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}])\p{Mn}+/gu;
const CAMEL_CASE = /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;

const COMMON_WORDS = new Set(
  [
    // English
    "a about after all also am an and any are as at be been before being but by can could did do does doing done for from get got had has have he her here him his how i if in into is it its just let may me more most my no not now of off on once only or other our out over own please s say said she should so some such t than that the their them then there these they this those through to too us up very was we were what when where which while who whom whose why will with would you your don doesn didn isn wasn won",
    // German
    "aber als am an auch auf aus bei bin bis bitte da damit dann das dass dein dem den denn der des die dies diese dieser dieses doch dort du ein eine einem einen einer eines er es etwas fur haben hat hatte hatten ich ihr im in ist ja jetzt kann kein keine man mein mit nach nicht noch nur oder ob schon sein sich sie sind so uber um und uns unser vom von vor war waren warum was welche welchen welcher welches wenn wer werden wie wieder wir wird wo wurde wurden zu zum zur",
  ].flatMap((words) => words.split(" ")),
);

/** One spelling for what a reader takes as the same text: width, invisible marks, digits, accents. */
const fold = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\p{Cf}\u0640]+/gu, "")
    .replace(/[٠-٩۰-۹]/gu, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/[ىی]/gu, "ي")
    .replace(/ک/gu, "ك")
    .replace(/ة/gu, "ه");
const foldMarks = (text: string) =>
  /^[\x20-\x7f]*$/u.test(text)
    ? text
    : text.normalize("NFD").replace(OPTIONAL_MARKS, "").normalize("NFC").replaceAll("ß", "ss");

/** `deploying`, `deployed` and `deploys` are one word. */
const stem = (word: string) => {
  if (!/^[a-z]{4,}$/u.test(word)) return word;
  let base = word;
  if (word.length >= 6 && word.endsWith("ing")) base = word.slice(0, -3);
  else if (word.length >= 5 && /(?:ed|es)$/u.test(word)) base = word.slice(0, -2);
  else if (word.endsWith("s") && !word.endsWith("ss")) base = word.slice(0, -1);
  if (base !== word) base = base.replace(/([bdfgmnprt])\1$/u, "$1");
  return base.length >= 4 ? base.replace(/e$/u, "") : base;
};

const unspacedTerms = (run: string) => {
  const letters = Array.from(run);
  return letters.length < 2
    ? letters
    : letters.slice(1).map((letter, index) => letters[index]! + letter);
};

/** The terms of one chunk without spaces: whole, and in its parts when it is a path or a name. */
const chunkTerms = (chunk: string): ReadonlyArray<string> => {
  const whole = chunk.replace(EDGES, "");
  if (whole === "") return [];
  const plain = (word: string) => stem(foldMarks(word.toLowerCase()));
  if (/^[\p{L}\p{M}]+$/u.test(whole) && !CAMEL_CASE.test(whole)) return [plain(whole)];
  const terms = new Set([foldMarks(whole.toLowerCase())]);
  // A file is asked for by its name, and an address by its host, without the rest of the path.
  for (const segment of whole.split(/[/\\:@]+/u)) {
    const name = segment.replace(EDGES, "");
    if (name === "") continue;
    terms.add(foldMarks(name.toLowerCase()));
    for (const part of name.split(/[^\p{L}\p{M}\p{N}]+/u)) {
      if (part === "") continue;
      terms.add(plain(part));
      const words = part.split(CAMEL_CASE);
      if (words.length > 1) for (const word of words) terms.add(plain(word));
    }
  }
  return [...terms];
};

/** Every term of `text`, repeated as often as it stands there. */
const passageTerms = (text: string): ReadonlyArray<string> => {
  const terms: string[] = [];
  const spaced = fold(text).replace(UNSPACED, (run) => {
    terms.push(...unspacedTerms(run));
    return " ";
  });
  for (const chunk of spaced.split(SEPARATORS))
    for (const term of chunkTerms(chunk))
      if (!COMMON_WORDS.has(term) && (term.length > 1 || /[^a-z]/u.test(term))) terms.push(term);
  return terms;
};

/** `text` in pieces that overlap, so that a sentence on a border stands whole in one of them. */
export const cutPieces = (
  text: string,
): ReadonlyArray<{ readonly start: number; readonly text: string }> => {
  const pieces: Array<{ start: number; text: string }> = [];
  for (let from = 0; ; from += PIECE_STEP) {
    let start = from;
    if (from > 0) {
      const space = text.slice(from, from + 40).search(/\s/u);
      if (space >= 0) start = from + space + 1;
      else if (/[\uDC00-\uDFFF]/u.test(text[from] ?? "")) start = from + 1;
    }
    const end = from + PIECE_CHARS;
    pieces.push({ start, text: text.slice(start, end).toWellFormed() });
    if (end >= text.length) return pieces;
  }
};

/** Numbers for the words of one chat, so that a passage keeps no strings. */
export class Vocabulary {
  readonly words: string[] = [];
  readonly #ids = new Map<string, number>();
  idOf(word: string) {
    let id = this.#ids.get(word);
    if (id === undefined) {
      id = this.words.length;
      this.words.push(word);
      this.#ids.set(word, id);
    }
    return id;
  }
}

export interface RankedText {
  /** Pairs of a word's number and how often it stands in the passage. */
  readonly terms: Uint32Array;
  readonly length: number;
}

export const rankedText = (vocabulary: Vocabulary, text: string): RankedText => {
  const counts = new Map<number, number>();
  const terms = passageTerms(text);
  for (const term of terms) {
    const id = vocabulary.idOf(term);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return { terms: Uint32Array.from([...counts].flat()), length: terms.length };
};

const repeats = (passage: RankedText, better: RankedText) => {
  const known = new Set<number>();
  for (let at = 0; at < better.terms.length; at += 2) known.add(better.terms[at]!);
  let shared = 0;
  for (let at = 0; at < passage.terms.length; at += 2)
    if (known.has(passage.terms[at]!)) shared += 1;
  return shared >= (passage.terms.length / 2) * REPEATED_SHARE;
};

/** Stands between results wherever the server may do something else before the ranking goes on. */
export const PAUSE = Symbol("pause");
const TEXTS_AT_ONCE = 1_000;

/**
 * The passages that hold words of `query`, best first: BM25, raised for newer turns, without
 * passages that mostly repeat a better one. Lazy, because the answer has room for only a few.
 */
export function* rankPassages<P extends RankedText & { readonly turn: number }>(input: {
  readonly query: string;
  readonly passages: ReadonlyArray<P>;
  readonly vocabulary: Vocabulary;
}): Generator<P | typeof PAUSE> {
  const { found, rarity } = yield* findTerms(
    [...new Set(passageTerms(input.query))],
    input.passages,
    input.vocabulary,
  );
  let total = 0;
  let newest = 0;
  for (const passage of input.passages) {
    total += passage.length;
    newest = Math.max(newest, passage.turn);
  }
  const average = Math.max(1, total / input.passages.length);
  yield PAUSE;
  yield* withoutRepeats(
    found.map(({ text, counts }) => {
      let score = 0;
      for (const [query, count] of counts)
        score +=
          (rarity[query]! * count * (K1 + 1)) /
          (count + K1 * (1 - B + (B * text.length) / average));
      const age = newest - text.turn;
      return { text, score: score * (1 + RECENCY_BONUS * 2 ** (-age / RECENCY_HALF_LIFE_TURNS)) };
    }),
  );
}

/** Which texts hold which of the wanted words, and how rare each of those words is among them. */
function* findTerms<P extends RankedText>(
  wanted: ReadonlyArray<string>,
  texts: ReadonlyArray<P>,
  { words }: Vocabulary,
): Generator<
  typeof PAUSE,
  {
    readonly found: ReadonlyArray<{
      readonly text: P;
      readonly counts: ReadonlyMap<number, number>;
    }>;
    readonly rarity: ReadonlyArray<number>;
  }
> {
  // For each word of the chat, the words of the query it stands for, and how well.
  const matches = new Map<number, Array<readonly [query: number, weight: number]>>();
  for (const [query, term] of wanted.entries()) {
    const parts = term.length >= PART_MIN_CHARS && /^[\p{L}\p{M}]+$/u.test(term);
    for (let id = 0; id < words.length; id += 1) {
      const word = words[id]!;
      const weight =
        word === term
          ? 1
          : parts && (word.includes(term) || (word.length >= PART_MIN_CHARS && term.includes(word)))
            ? PART_WEIGHT
            : 0;
      if (weight === 0) continue;
      const known = matches.get(id);
      if (known === undefined) matches.set(id, [[query, weight]]);
      else known.push([query, weight]);
    }
    yield PAUSE;
  }
  const holding = new Array<number>(wanted.length).fill(0);
  const found: Array<{ readonly text: P; readonly counts: ReadonlyMap<number, number> }> = [];
  for (const [index, text] of (matches.size === 0 ? [] : texts).entries()) {
    if (index % TEXTS_AT_ONCE === TEXTS_AT_ONCE - 1) yield PAUSE;
    let counts: Map<number, number> | undefined;
    for (let at = 0; at < text.terms.length; at += 2) {
      const queries = matches.get(text.terms[at]!);
      if (queries === undefined) continue;
      counts ??= new Map();
      for (const [query, weight] of queries)
        counts.set(query, (counts.get(query) ?? 0) + weight * text.terms[at + 1]!);
    }
    if (counts === undefined) continue;
    for (const query of counts.keys()) holding[query]! += 1;
    found.push({ text, counts });
  }
  const rarity = holding.map((held) => Math.log(1 + (texts.length - held + 0.5) / (held + 0.5)));
  yield PAUSE;
  return { found, rarity };
}

function* withoutRepeats<P extends RankedText & { readonly turn: number }>(
  scored: ReadonlyArray<{ readonly text: P; readonly score: number }>,
): Generator<P> {
  const given: P[] = [];
  for (const { text } of scored.toSorted(
    (one, other) => other.score - one.score || other.text.turn - one.text.turn,
  )) {
    if (given.some((better) => repeats(text, better))) continue;
    given.push(text);
    yield text;
  }
}

/**
 * Words with which an agent or a program says that something was refused, is a rule, waits or is
 * done, in the languages of the app. What the owner wrote or decided counts without them, and so
 * do commands, so a language that is missing here loses only the agent's own sentences.
 */
const SETTLED_WORDS = [
  // English
  "never|don't|do not|must not|won't|only|always|instead|rejected|refused|declined|dropped|ruled out|decided|agreed|on hold|paused|postponed|wait(?:s|ing)?|until|blocked|already|done|finished|sent|published|released|deployed|pushed|merged|deleted|removed|cancel(?:l)?ed",
  // German
  "nie|niemals|nicht mehr|nur|immer|stattdessen|abgelehnt|verworfen|entschieden|vereinbart|pausiert|verschoben|warten|wartet|solange|erst wenn|blockiert|bereits|schon|erledigt|fertig|gesendet|verschickt|veröffentlicht|gepusht|gemergt|gelöscht|entfernt",
  // Spanish
  "nunca|jamás|solo|sólo|siempre|rechazad[oa]s?|descartad[oa]s?|decidido|en pausa|aplazad[oa]s?|esperar|espera|hasta que|bloquead[oa]s?|ya|hech[oa]s?|terminad[oa]s?|enviad[oa]s?|publicad[oa]s?|fusionad[oa]s?|eliminad[oa]s?|borrad[oa]s?",
  // French
  "jamais|seulement|uniquement|toujours|refusée?s?|rejetée?s?|abandonnée?s?|décidé|en attente|en pause|reportée?s?|attendre|jusqu'à|bloquée?s?|déjà|terminée?s?|envoyée?s?|publiée?s?|fusionnée?s?|supprimée?s?",
  // Portuguese
  "nunca|jamais|só|somente|apenas|sempre|rejeitad[oa]s?|recusad[oa]s?|descartad[oa]s?|decidido|em espera|adiad[oa]s?|aguardar|aguardando|até que|bloquead[oa]s?|já|feit[oa]s?|concluíd[oa]s?|enviad[oa]s?|publicad[oa]s?|mesclad[oa]s?|excluíd[oa]s?|removid[oa]s?",
  // Polish
  "nigdy|tylko|zawsze|odrzucon[aeoy]|porzucon[aeoy]|zdecydowan[eo]|wstrzyman[aeoy]|odłożon[aeoy]|czekać|czeka|dopóki|zablokowan[aeoy]|już|gotowe|zrobion[aeoy]|wysłan[aeoy]|opublikowan[aeoy]|scalon[aeoy]|usunięt[aeoy]",
  // Swedish
  "aldrig|bara|endast|alltid|avvisa(?:d|t|de)|avfärda(?:d|t|de)|beslutat|pausa(?:d|t|de)|uppskjut(?:en|et|na)|vänta|väntar|tills|blockera(?:d|t|de)|redan|klar|klart|skicka(?:d|t|de)|publicera(?:d|t|de)|raderade?s?|borttage[nt]",
  // Russian
  "никогда|нельзя|только|всегда|отклон[её]н\\p{L}*|отказал\\p{L}*|решили|решено|отложен\\p{L}*|приостановлен\\p{L}*|ждать|жд[её]м|пока не|заблокирован\\p{L}*|уже|готово|сделан\\p{L}*|отправлен\\p{L}*|опубликован\\p{L}*|удал[её]н\\p{L}*",
];
const SETTLED_UNSPACED =
  // Chinese, Japanese, Korean
  /不要|从不|绝不|只能|必须|总是|拒绝|否决|放弃|决定|暂停|搁置|推迟|等待|直到|阻塞|已经|已完成|完成了|已发送|已发布|已合并|已删除|決して|しないで|禁止|のみ|だけ|必ず|常に|却下|見送|中止|決定|保留|延期|待って|まで|ブロック|すでに|既に|完了|済み|送信し|公開し|マージし|削除し|절대|하지 ?마|않기로|오직|항상|반드시|거절|거부|제외|결정|보류|연기|대기|기다|까지|막혀|차단|이미|완료|보냈|전송했|발행했|게시했|병합했|삭제했/u;
const SETTLED = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${SETTLED_WORDS.join("|")})(?![\\p{L}\\p{N}])`,
  "iu",
);

export const saysSettled = (sentence: string) => {
  const text = sentence.replaceAll("’", "'").normalize("NFC");
  return SETTLED.test(text) || SETTLED_UNSPACED.test(text);
};

/** Words of a request that ask whether something is settled; they say nothing about what. */
const ASKING = new Set(
  passageTerms(
    "owner user refuse refused reject rejected decline declined drop dropped forbid forbidden allow allowed rule rules decision decisions decide decided agree agreed hold wait waiting until block blocked already done finished never always only yet pause paused postpone postponed",
  ),
);

const SENTENCE_CHARS = 400;
const SENTENCE_END = /(?<=[.!?؟।]["”»)]?)\s+|(?<=[。！？])|\n+/u;
const MARKDOWN_START = /^(?:\s|#{1,6}\s|[-*+>]\s|\d+[.)]\s)+/u;

export const sentencesOf = (text: string): ReadonlyArray<string> =>
  text.split(SENTENCE_END).flatMap((line) => {
    const sentence = line.replace(MARKDOWN_START, "").trim();
    if (sentence === "") return [];
    return [
      sentence.length > SENTENCE_CHARS
        ? `${sentence.slice(0, SENTENCE_CHARS - 3).toWellFormed()}...`
        : sentence,
    ];
  });

/** The lines closest to `query`, by the rare words they share with it, whatever their age. */
export function* rankSettled<
  L extends RankedText & { readonly turn: number; readonly weight: number },
>(input: {
  readonly query: string;
  readonly lines: ReadonlyArray<L>;
  readonly vocabulary: Vocabulary;
}): Generator<L | typeof PAUSE> {
  const terms = [...new Set(passageTerms(input.query))];
  const subject = terms.filter((term) => !ASKING.has(term));
  const { found, rarity } = yield* findTerms(
    subject.length === 0 ? terms : subject,
    input.lines,
    input.vocabulary,
  );
  yield* withoutRepeats(
    found.map(({ text, counts }) => {
      let shared = 0;
      for (const [query, count] of counts) shared += rarity[query]! * Math.min(1, count);
      return { text, score: (shared / Math.sqrt(text.length)) * text.weight };
    }),
  );
}
