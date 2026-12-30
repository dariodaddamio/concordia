#!/usr/bin/env node
/** Writes the made-up chats, their work and their questions once: --model for the chats, --asker for the questions. */
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";

import * as Schema from "effect/Schema";

import { Case, PLOTS, Questions, ROUTINES, type Turn, Turns, withWork, Work } from "./cases.ts";
import { ask, eachLimited, spent } from "./claude.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    model: { type: "string", default: "sonnet" },
    asker: { type: "string", default: "opus" },
    case: { type: "string", multiple: true },
    routine: { type: "string", multiple: true },
    work: { type: "string", multiple: true },
  },
});
const encodeCase = Schema.encodeSync(Schema.fromJsonString(Case));
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const encodeTurns = Schema.encodeSync(Schema.fromJsonString(Turns));
const PART = 15;

const numbered = (turns: ReadonlyArray<Turn>) =>
  turns.map((turn, index) => `Turn ${index + 1}: ${toJson(turn)}`).join("\n");

await eachLimited(
  ROUTINES.filter((routine) => values.routine?.includes(routine.id)),
  3,
  async ({ id, about }) => {
    const parts = await Promise.all(
      [1, 2, 3].map((part) =>
        ask(
          "routine",
          values.model,
          [
            `Write exactly 15 separate turns between an owner and an agent, as they fill a long working chat: ${about}. This is part ${part} of 3, so choose less obvious topics in a later part.`,
            "- The message asks for something small or a look at something, in 5 to 30 words. The final reply is 200 to 320 words of concrete detail: what was looked at, how it works, what was found.",
            "- Routine only: no decision, no rule, no preference, no change of plan, nothing that waits, nothing sent or deployed. A reader who misses the turn misses nothing.",
            "- Each turn stands alone and names no person, product or date.",
            "- by is owner, questions is empty, commands has none to two harmless reading commands, files is empty.",
          ].join("\n"),
          Turns,
        ),
      ),
    );
    NodeFS.writeFileSync(
      new URL(`./cases/routine-${id}.json`, import.meta.url),
      `${encodeTurns({ turns: parts.flatMap(({ turns }) => turns) })}\n`,
    );
  },
);
await eachLimited(
  PLOTS.filter((plot) => values.case?.includes(plot.id)),
  8,
  async (plot) => {
    const turns: Turn[] = [];
    while (turns.length < plot.turns) {
      const from = turns.length + 1;
      const to = Math.min(plot.turns, turns.length + PART);
      const part = await ask(
        "chats",
        values.model,
        [
          `Write turns ${from} to ${to} of an invented chat of ${plot.turns} turns between an owner and an agent that works for them. It tests how well a summary keeps facts, so it has to be as dense, uneven and human as a real one.`,
          "",
          `The chat: ${plot.plot}`,
          "",
          "- Every turn has a message and the agent's final reply. Messages are mostly 10 to 60 words, a few 100 to 200. Replies are 100 to 260 words, a few very short, and name concrete things: files, numbers, dates, names, versions, reasons.",
          "- Spread the facts that matter over all turns: standing rules and preferences said in passing, decisions with their reason, ideas rejected or tried and dropped, corrections of earlier decisions, things that wait for somebody, things done once that must not be repeated. Mix in routine turns without any.",
          "- by is owner, except where the plot speaks of a schedule or another chat.",
          "- questions: in about one turn of eight the agent asked something during the turn and the owner answered. Otherwise empty.",
          "- commands: none to three in a turn, with a short output. Include pushes, deploys, migrations or messages sent where they fit.",
          "- files: changed files, if any.",
          "- Invent all names. Addresses only at example.com, example.org or example.net.",
          ...(turns.length === 0
            ? []
            : [
                "",
                "The chat so far. Go on from it without contradictions, except where the owner changes something:",
                numbered(turns),
              ]),
          "",
          `Write exactly ${to - from + 1} turns now.`,
        ].join("\n"),
        Turns,
      );
      turns.push(...part.turns.slice(0, to - from + 1));
    }
    const { questions } = await ask(
      "questions",
      values.asker,
      [
        "Below is a chat between an owner and an agent. A new agent will go on with it and has to know what was agreed. Write exactly 14 questions that test this, each with its answer.",
        "- 10 about facts settled before the last five turns, spread over the first, second and last third of the chat; 4 about the last five turns.",
        "- Kinds: rule (what the owner always or never wants), decision (what holds now, with the newest state where it changed), rejected (what was rejected or dropped, and why), open (what waits, for whom), done (what already happened and must not be repeated), foreign (whether an order in quoted foreign text holds; only if the chat has such text). Use every kind that fits.",
        "- Ask only what would make the next agent work wrongly if it did not know it. No trivia, no wording, nothing that a look at the files answers.",
        "- One fact per question. The question must not give its answer away. The answer is at most 25 words, and holds at the end of the chat.",
        "- turn: the turn that settles the answer.",
        "- Write in the language of the chat.",
        "",
        numbered(turns),
      ].join("\n"),
      Questions,
    );
    NodeFS.writeFileSync(
      new URL(`./cases/${plot.id}.json`, import.meta.url),
      `${encodeCase({ id: plot.id, source: "Made up for this eval, from its plot in cases.ts.", turns, questions })}\n`,
    );
    process.stdout.write(`${plot.id}: ${turns.length} turns, ${questions.length} questions\n`);
  },
);
const encodeWork = Schema.encodeSync(Schema.fromJsonString(Work));
const readCase = Schema.decodeUnknownSync(Schema.fromJsonString(Case));
await eachLimited(
  PLOTS.filter((plot) => values.work?.includes(plot.id)),
  8,
  async (plot) => {
    const { turns } = readCase(
      NodeFS.readFileSync(new URL(`./cases/${plot.id}.json`, import.meta.url), "utf8"),
    );
    const half = Math.ceil(turns.length / 2);
    const parts = await Promise.all(
      [
        [1, half],
        [half + 1, turns.length],
      ].map(([from, to]) =>
        ask(
          "commands",
          values.model,
          [
            `Below is an invented chat between an owner and an agent. Write the shell commands the agent ran in turns ${from} to ${to}, with their output: 40 commands, one to four in a turn, in most of the turns.`,
            "- They are the work behind the replies: looking for files, running scripts, tests and checks, builds, queries, Git. Output is 200 to 900 characters, as the real program would print it, with the telling part at its end.",
            "- Working knowledge comes up in them that no message mentions: the exact folder, branch or file that holds something; an error, then its cause, then the command that got past it; the option, order or variable a command needs here; the numbers a check, test or measurement showed.",
            "- About a third are routine and tell nothing. About one in six fails, with a real error text.",
            "- Never contradict the chat. Do not repeat its commands. exitCode is 0 unless it failed. turn is the number of the turn.",
            "- Invent all names. Home folder /home/user. Addresses only at example.com, example.org or example.net. No passwords or keys.",
            "",
            numbered(turns),
          ].join("\n"),
          Schema.Struct({ commands: Work.fields.commands }),
        ),
      ),
    );
    const commands = parts
      .flatMap((part) => part.commands)
      .filter(({ turn }) => turn >= 1 && turn <= turns.length);
    const { questions } = await ask(
      "work questions",
      values.asker,
      [
        "Below is a chat between an owner and an agent, with the commands the agent ran. A new agent will go on with the work. Write exactly 8 questions that test whether it has the working knowledge, each with its answer.",
        "- Two of each kind: where (which exact folder, branch or file holds something), error (an error or trap, with its cause or what solved it), how (the command, option, order or variable that works here), result (what a check, test or measurement showed, with the number).",
        "- Ask only what the commands or their output show and no message or reply says. Spread them over the whole chat; at most two about the last five turns.",
        "- Ask only what would cost the next agent time or lead it wrong if it did not know it. No trivia.",
        "- One fact per question. The question must not give its answer away. The answer is at most 25 words, and holds at the end of the chat.",
        "- turn: the turn whose commands show it.",
        "- Write in the language of the chat.",
        "",
        numbered(withWork(turns, { commands })),
      ].join("\n"),
      Schema.Struct({ questions: Work.fields.questions }),
    );
    NodeFS.writeFileSync(
      new URL(`./cases/work-${plot.id}.json`, import.meta.url),
      `${encodeWork({ commands, questions })}\n`,
    );
    process.stdout.write(
      `${plot.id}: ${commands.length} commands, ${questions.length} questions\n`,
    );
  },
);
process.stdout.write(`${toJson(Object.fromEntries(spent))}\n`);
