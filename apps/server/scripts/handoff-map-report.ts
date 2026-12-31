#!/usr/bin/env node
/**
 * Prints how a handoff map and the message selection it replaces answer questions about six chats.
 * With `--db <statev2.sqlite> --thread <id> [--through-turn <n>]` it prints the map of one real chat
 * and the size of its parts instead. That needs no server, calls no model and writes nothing.
 */
import * as NodeUtil from "node:util";

import {
  DEFAULT_HANDOFF_TOKEN_CAP,
  handoffByteCap,
  handoffCoverage,
  historicalMessage,
  limitCommandOutput,
  estimateTextTokens,
  renderHistory,
  selectHistory,
} from "@concordia/provider-core/server/handoffBudget";
import {
  handoffMapFacts,
  renderHandoffMap,
  type HandoffMapLiveState,
} from "@concordia/provider-core/server/handoffMap";
import { ProviderInstanceId } from "@concordia/contracts";

import { historyRedaction } from "../src/orchestration-v2/historyRedaction.ts";
import { saysSettled, sentencesOf } from "../src/orchestration-v2/passageRanking.ts";
import { buildHandoffChat, HANDOFF_CHATS } from "../testkit/HandoffMapChats.ts";
import { mapOfSavedChat } from "./handoffMapOfSavedChat.ts";

type Chat = ReturnType<typeof buildHandoffChat>;

const live: HandoffMapLiveState = {
  chat: "Example",
  from: "Work (claude-work), model model-a",
  to: "Second (claude-second), model model-a",
  reason: "the chat moved to another account",
  tasks: { lines: [] },
  git: { lines: ["Branch main, commit 1234567890, no upstream", "Status: clean"] },
  running: { lines: [] },
  ports: { lines: [] },
  openItems: { lines: [] },
  recent: { turns: [] },
};

const { values: options } = NodeUtil.parseArgs({
  options: {
    print: { type: "string", multiple: true },
    db: { type: "string" },
    thread: { type: "string" },
    "through-turn": { type: "string" },
  },
});

/** Characters of each part of a map, by its heading. */
const partSizes = (text: string) =>
  text.split(/^(?=## )/mu).map((part) => ({
    name: part.startsWith("## ") ? part.slice(3, part.indexOf("\n")) : "Head",
    chars: part.length,
  }));
const sizeTable = (text: string) =>
  [
    "| Part | Characters | Share |",
    "| --- | ---: | ---: |",
    ...partSizes(text).map(
      ({ name, chars }) => `| ${name} | ${chars} | ${Math.round((chars / text.length) * 100)}% |`,
    ),
    `| All, ${Buffer.byteLength(text)} bytes | ${text.length} | |`,
  ].join("\n");

function mapOf(chat: Chat) {
  const facts = handoffMapFacts({
    sourceThreadId: chat.threadId,
    fromProviderInstanceId: ProviderInstanceId.make("claude-work"),
    items: chat.items,
    runs: chat.runs,
    redact: historyRedaction,
    settledIn: (text) => sentencesOf(text).filter(saysSettled),
  });
  return renderHandoffMap({ facts, live, budget: 64_000, finish: (text) => text })!;
}

function selectionOf(chat: Chat) {
  const selected = selectHistory({
    messages: chat.items.flatMap((item) => {
      const message = historicalMessage(limitCommandOutput(item));
      return message === null ? [] : [message];
    }),
    coverage: handoffCoverage({
      threadId: chat.threadId,
      coveredRunOrdinals: { from: 1, to: chat.turns },
      items: chat.items,
    }),
    budget: handoffByteCap(DEFAULT_HANDOFF_TOKEN_CAP),
  });
  return renderHistory(selected.messages, selected.context);
}

/** What one call for a turn returns: every item, each cut at the length the map's call asks for. */
const readTurn = (chat: Chat, turn: number) => {
  const runId = chat.runs[turn - 1]!.id;
  return chat.items
    .filter((item) => item.runId === runId)
    .map((item) => (historicalMessage(item)?.text ?? "").slice(0, 4_000))
    .join("\n")
    .slice(0, 30_000);
};

function answerInMap(chat: Chat, text: string, question: Chat["questions"][number]) {
  if (question.answer.test(text)) return "in the text";
  // Reachable only when a message or an index line names the topic, and that turn holds the answer.
  const lines = text.split("\n");
  const found = lines.some((line) => {
    const turn = /^(?:(\d+)\. |\[\d+, turn (\d+)\])/u.exec(line)?.slice(1).find(Boolean);
    return (
      turn !== undefined &&
      question.topic.test(line) &&
      question.answer.test(readTurn(chat, Number(turn)))
    );
  });
  return found ? "one call" : "lost";
}

function answerInSelection(chat: Chat, text: string, question: Chat["questions"][number]) {
  if (question.answer.test(text)) return "in the text";
  const listed = /Omitted item IDs, newest last: ([^ ]+(?:, [^ ]+)*)\./u
    .exec(text)?.[1]
    ?.split(", ");
  const holds = chat.items.some(
    (item) =>
      listed?.includes(item.id) === true &&
      question.answer.test(historicalMessage(item)?.text ?? ""),
  );
  return holds ? "one call, by bare ID" : "lost";
}

function reportExamples() {
  const rows: string[] = [
    "| Chat | Turns | Question | Map | Today |",
    "| --- | ---: | --- | --- | --- |",
  ];
  const sizes: string[] = [
    "| Chat | Turns | Map tokens | Today tokens | Map build ms (median of 5) |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  const totals = { map: 0, mapText: 0, today: 0, todayText: 0, asked: 0 };
  for (const script of HANDOFF_CHATS) {
    const chat = buildHandoffChat(script);
    const times = Array.from({ length: 5 }, () => {
      const start = performance.now();
      mapOf(chat);
      return performance.now() - start;
    }).toSorted((a, b) => a - b);
    const map = mapOf(chat);
    const selection = selectionOf(chat);
    sizes.push(
      `| ${chat.name} | ${chat.turns} | ${map.tokens} | ${estimateTextTokens(selection)} | ${times[2]!.toFixed(1)} |`,
    );
    for (const question of chat.questions) {
      const fromMap = answerInMap(chat, map.text, question);
      const today = answerInSelection(chat, selection, question);
      totals.asked++;
      if (fromMap !== "lost") totals.map++;
      if (fromMap === "in the text") totals.mapText++;
      if (today !== "lost") totals.today++;
      if (today === "in the text") totals.todayText++;
      rows.push(
        `| ${chat.name} | ${chat.turns} | ${question.kind}: ${question.question} | ${fromMap} | ${today} |`,
      );
    }
    if (options.print?.includes(chat.name))
      process.stdout.write(`${map.text}\n\n${sizeTable(map.text)}\n\n`);
  }
  process.stdout.write(
    `${[
      ...rows,
      "",
      ...sizes,
      "",
      `Map: ${totals.map} of ${totals.asked} answered or one call away (${totals.mapText} in the text).`,
      `Today: ${totals.today} of ${totals.asked} (${totals.todayText} in the text).`,
    ].join("\n")}\n`,
  );
}

if (options.db === undefined) reportExamples();
else {
  const throughTurn =
    options["through-turn"] === undefined ? undefined : Number(options["through-turn"]);
  if (options.thread === undefined || (throughTurn !== undefined && !(throughTurn >= 1)))
    throw new Error("Use --db <path to a statev2.sqlite> --thread <id> [--through-turn <n>].");
  const map = await mapOfSavedChat({ db: options.db, thread: options.thread, throughTurn });
  process.stdout.write(`${map}\n\n${sizeTable(map)}\n`);
}
