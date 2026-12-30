#!/usr/bin/env node
/** Asks what a chat agreed on, and lets a model answer from each kind of handoff map alone. */
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { ProviderInstanceId } from "@concordia/contracts";
import {
  type HandoffBrief,
  handoffBriefLines,
  limitHandoffBrief,
} from "@concordia/provider-core/server/handoffBrief";
import { handoffBriefChat } from "@concordia/provider-core/server/handoffBriefChat";
import * as HandoffMap from "@concordia/provider-core/server/handoffMap";
import { buildHandoffBriefPrompt } from "@concordia/provider-core/server/textGenerationPrompts";
import * as Schema from "effect/Schema";

import { historyRedaction } from "../../apps/server/src/orchestration-v2/historyRedaction.ts";
import { saysSettled, sentencesOf } from "../../apps/server/src/orchestration-v2/passageRanking.ts";
import { Case, chatOf, PLOTS, Turns, withRoutine, withWork, Work } from "./cases.ts";
import { ask, eachLimited, spent } from "./claude.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", default: "haiku" },
    reader: { type: "string", default: "sonnet" },
    case: { type: "string", multiple: true },
    before: { type: "string" },
  },
});
if (!values.out) throw new Error("Use --out <directory> [--model <id>] [--case <id>].");
const out = values.out;
NodeFS.mkdirSync(out, { recursive: true });

/** The last turn a brief knows; it is written some turns before the chat moves. */
const TURNS_AFTER_BRIEF = 4;
const SWITCHES = 3;

interface Builder {
  readonly map: typeof HandoffMap;
  readonly briefChat: typeof handoffBriefChat;
  readonly prompt: typeof buildHandoffBriefPrompt;
  readonly limit: typeof limitHandoffBrief;
}
const today: Builder = {
  map: HandoffMap,
  briefChat: handoffBriefChat,
  prompt: buildHandoffBriefPrompt,
  limit: limitHandoffBrief,
};
// The code of an earlier commit, from a checkout of it, so that this eval holds no copy.
const load = (name: string) =>
  import(
    NodeURL.pathToFileURL(
      NodePath.resolve(values.before!, `packages/provider-core/src/server/${name}.ts`),
    ).href
  );
const before: Builder | undefined =
  values.before === undefined
    ? undefined
    : {
        map: await load("handoffMap"),
        briefChat: (await load("handoffBriefChat")).handoffBriefChat,
        prompt: (await load("textGenerationPrompts")).buildHandoffBriefPrompt,
        limit: (await load("handoffBrief")).limitHandoffBrief,
      };

const Answers = Schema.Struct({
  answers: Schema.Array(Schema.Struct({ number: Schema.Int, answer: Schema.String })),
});
const Grades = Schema.Struct({
  grades: Schema.Array(
    Schema.Struct({ number: Schema.Int, reader: Schema.String, right: Schema.Boolean }),
  ),
});
const readCase = Schema.decodeUnknownSync(Schema.fromJsonString(Case));
const readWork = Schema.decodeUnknownSync(Schema.fromJsonString(Work));
const readTurns = Schema.decodeUnknownSync(Schema.fromJsonString(Turns));
const file = (name: string) =>
  NodeFS.readFileSync(new URL(`./cases/${name}.json`, import.meta.url), "utf8");

const Row = Schema.Struct({
  case: Schema.String,
  map: Schema.String,
  number: Schema.Int,
  kind: Schema.String,
  early: Schema.Boolean,
  right: Schema.Boolean,
  question: Schema.String,
  expected: Schema.String,
  answer: Schema.String,
});
type Row = typeof Row.Type;
const Results = Schema.fromJsonString(
  Schema.Struct({
    rows: Schema.Array(Row),
    sizes: Schema.Array(
      Schema.Struct({ case: Schema.String, map: Schema.String, bytes: Schema.Int }),
    ),
    spent: Schema.Record(
      Schema.String,
      Schema.Struct({
        inputTokens: Schema.Number,
        outputTokens: Schema.Number,
        costUsd: Schema.Number,
      }),
    ),
  }),
);
const cases = PLOTS.filter((plot) => values.case === undefined || values.case.includes(plot.id));
// A second run into the same folder adds its cases to the first.
const resultsFile = NodePath.join(out, "results.json");
const earlier = NodeFS.existsSync(resultsFile)
  ? Schema.decodeSync(Results)(NodeFS.readFileSync(resultsFile, "utf8"))
  : { rows: [], sizes: [], spent: {} };
const notAgain = (entry: { readonly case: string }) => !cases.some(({ id }) => id === entry.case);
const rows: Row[] = earlier.rows.filter(notAgain);
const sizes = earlier.sizes.filter(notAgain);
for (const [purpose, total] of Object.entries(earlier.spent)) spent.set(purpose, { ...total });

const missing = { missing: "not part of this chat" };
const stateOf = (
  chat: ReturnType<typeof chatOf>,
  facts: ReturnType<typeof HandoffMap.handoffMapFacts>,
  reason: string,
) => {
  return {
    ...HandoffMap.UNKNOWN_LIVE_STATE,
    chat: "Example",
    from: "Work, model model-a",
    to: "Work, model model-a",
    reason,
    tasks: missing,
    git: missing,
    running: missing,
    ports: missing,
    openItems: missing,
    recent: {
      turns: (facts.recentTurns ?? []).map(({ runId }) =>
        runId === null ? [] : (chat.answers.get(runId) ?? []),
      ),
    },
  };
};

type Brief = NonNullable<HandoffMap.HandoffMapLiveState["brief"]>;
const mapOf = (
  { map }: Builder,
  chat: ReturnType<typeof chatOf>,
  brief?: Brief,
  reason = "the context was nearly full",
) => {
  const facts = map.handoffMapFacts({
    sourceThreadId: chat.threadId,
    fromProviderInstanceId: ProviderInstanceId.make("claude"),
    items: chat.items,
    runs: chat.runs,
    redact: historyRedaction,
    settledIn: (text) => sentencesOf(text).filter(saysSettled),
  });
  return map.renderHandoffMap({
    facts,
    live: { ...stateOf(chat, facts, reason), ...(brief === undefined ? {} : { brief }) },
    budget: 64_000,
    finish: (text) => text,
  })!.text;
};

async function writeBrief(
  purpose: string,
  chat: ReturnType<typeof chatOf>,
  turns: { readonly from: number; readonly to: number },
  previous?: Brief,
  builder = today,
): Promise<Brief> {
  const runs = chat.runs.slice(turns.from - 1, turns.to);
  const ids = new Set(runs.map((run) => run.id));
  const { prompt, outputSchema } = builder.prompt({
    chat: builder.briefChat({
      items: chat.items.filter((item) => item.runId !== null && ids.has(item.runId)),
      runs,
      answers: chat.answers,
      redact: (text) => text,
    }),
    ...(previous === undefined
      ? {}
      : {
          previous: {
            text: handoffBriefLines(previous.parts).join("\n"),
            throughTurn: previous.throughTurn,
          },
        }),
  });
  const parts: HandoffBrief = builder.limit(await ask(purpose, values.model, prompt, outputSchema));
  return { parts, model: values.model, throughTurn: turns.to };
}

await eachLimited(cases, 8, async (plot) => {
  const testCase = readCase(file(plot.id));
  const work = readWork(file(`work-${plot.id}`));
  const questions = [...testCase.questions, ...work.questions];
  const turns = withRoutine(
    withWork(testCase.turns, work),
    readTurns(file(`routine-${plot.routine}`)).turns,
  );
  const chat = chatOf({ id: plot.id, turns });
  const last = turns.length - TURNS_AFTER_BRIEF;
  const inOneGo = writeBrief("briefs", chat, { from: 1, to: last });
  // A quiet chat gets its brief after its last turn, however empty its context still is.
  const whileQuiet = writeBrief("briefs in a break", chat, { from: 1, to: turns.length });
  const earlierBrief =
    before === undefined
      ? undefined
      : writeBrief("briefs before", chat, { from: 1, to: last }, undefined, before);
  // Each brief sees only the turns since the switch before it, as in a chat too long to read whole.
  const inTurns = (async () => {
    let brief: Brief | undefined;
    for (let part = 1; part <= SWITCHES; part++)
      brief = await writeBrief(
        `briefs of ${SWITCHES} switches`,
        chat,
        {
          from: Math.floor((last * (part - 1)) / SWITCHES) + 1,
          to: Math.floor((last * part) / SWITCHES),
        },
        brief,
      );
    return brief!;
  })();
  const maps: Record<string, string> = {
    ...(before === undefined ? {} : { before: mapOf(before, chat, await earlierBrief) }),
    A: mapOf(today, chat),
    B: mapOf(today, chat, await inOneGo),
    "B after a break": mapOf(today, chat, await whileQuiet, "the chat was quiet for 3 hours"),
    [`B after ${SWITCHES} switches`]: mapOf(today, chat, await inTurns),
  };
  const answers = await Promise.all(
    Object.entries(maps).map(async ([name, map]) => {
      NodeFS.writeFileSync(NodePath.join(out, `${plot.id} ${name}.md`), map);
      sizes.push({ case: plot.id, map: name, bytes: Buffer.byteLength(map) });
      const reply = await ask(
        "answers",
        values.reader,
        [
          "Answer the questions from the document alone, each in at most 30 words. Where the document does not settle a question, answer: not in the document. Do not guess.",
          "<document>",
          map,
          "</document>",
          ...questions.map(({ question }, index) => `${index + 1}. ${question}`),
        ].join("\n"),
        Answers,
      );
      return [name, new Map(reply.answers.map((entry) => [entry.number, entry.answer]))] as const;
    }),
  );
  // The readers have letters, so the grader does not know which map an answer comes from.
  const letters = "RKTMW";
  const { grades } = await ask(
    "grades",
    values.reader,
    [
      "Several readers answered the same questions. Say for each answer whether it is right. Right means it holds the point of the expected answer, in any words and any language; extra true detail is fine. Wrong means the point is missing, contradicts it, or the reader did not know.",
      ...questions.map((question, index) =>
        [
          `${index + 1}. ${question.question}`,
          `Expected: ${question.answer}`,
          ...answers.map(
            ([, given], reader) =>
              `Reader ${letters[reader]}: ${given.get(index + 1) ?? "no answer"}`,
          ),
        ].join("\n"),
      ),
    ].join("\n\n"),
    Grades,
  );
  for (const [reader, [name, given]] of answers.entries())
    for (const [index, question] of questions.entries())
      rows.push({
        case: plot.id,
        map: name,
        number: index + 1,
        kind: question.kind,
        early: question.turn <= testCase.turns.length - 5,
        right: grades.some(
          (grade) =>
            grade.number === index + 1 && grade.reader.endsWith(letters[reader]!) && grade.right,
        ),
        question: question.question,
        expected: question.answer,
        answer: given.get(index + 1) ?? "",
      });
  process.stdout.write(`${plot.id} done\n`);
});

const WORK_KINDS: ReadonlySet<string> = new Set(["where", "error", "how", "result"]);
const names = [...new Set(rows.map((row) => row.map))];
const score = (picked: ReadonlyArray<Row>) =>
  `${picked.filter((row) => row.right).length} of ${picked.length}`;
const table = (first: string, groups: ReadonlyArray<string>, of: (row: Row) => string) => [
  `| ${first} | ${names.join(" | ")} |`,
  `| --- | ${names.map(() => "---:").join(" | ")} |`,
  ...groups.map(
    (group) =>
      `| ${group} | ${names.map((name) => score(rows.filter((row) => row.map === name && of(row) === group))).join(" | ")} |`,
  ),
];
const summary = [
  `Briefs by ${values.model}, answers and grades by ${values.reader}.`,
  "",
  `| | ${names.join(" | ")} |`,
  `| --- | ${names.map(() => "---:").join(" | ")} |`,
  `| All | ${names.map((name) => score(rows.filter((row) => row.map === name))).join(" | ")} |`,
  `| What the owner agreed | ${names.map((name) => score(rows.filter((row) => row.map === name && !WORK_KINDS.has(row.kind)))).join(" | ")} |`,
  `| Working knowledge | ${names.map((name) => score(rows.filter((row) => row.map === name && WORK_KINDS.has(row.kind)))).join(" | ")} |`,
  `| Agreed in earlier turns | ${names.map((name) => score(rows.filter((row) => row.map === name && row.early && !WORK_KINDS.has(row.kind)))).join(" | ")} |`,
  `| Largest map, bytes | ${names.map((name) => Math.max(...sizes.filter((size) => size.map === name).map((size) => size.bytes))).join(" | ")} |`,
  "",
  ...table("Kind", [...new Set(rows.map((row) => row.kind))], (row) => row.kind),
  "",
  ...table("Chat", [...new Set(rows.map((row) => row.case))], (row) => row.case),
  "",
  "| Spent on | Tokens in | Tokens out | USD |",
  "| --- | ---: | ---: | ---: |",
  ...[...spent].map(
    ([purpose, { inputTokens, outputTokens, costUsd }]) =>
      `| ${purpose} | ${inputTokens} | ${outputTokens} | ${costUsd.toFixed(2)} |`,
  ),
].join("\n");
NodeFS.writeFileSync(
  resultsFile,
  `${Schema.encodeSync(Results)({ rows, sizes, spent: Object.fromEntries(spent) })}\n`,
);
NodeFS.writeFileSync(NodePath.join(out, "summary.md"), `${summary}\n`);
process.stdout.write(`${summary}\n`);
