import { assert, describe, it } from "@effect/vitest";
import { type MessageId, ScheduledTaskId } from "@concordia/contracts";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

describe("Spec: The board of a chat's questions, answers and decisions", () => {
  it.effect("keeps a question through scheduled messages until its answer replaces nothing", () => {
    const story = Story.make({ name: "thread-board" });
    const t1 = Thread.ref("board");
    let asked: MessageId | undefined;
    return story(
      Story.runningTurn(t1, "Which port does the server use? And why two databases?"),
      Story.projection(t1, ({ thread, messages }) => {
        assert.isUndefined(thread.board);
        asked = messages.find((message) => message.role === "user")!.id;
      }),
      Story.when(
        Thread.writeBoard(t1, [
          { text: "Which port does the server use?" },
          { text: "Why two databases?" },
        ]),
      ),
      Story.when(Thread.writeBoard(t1, [{ id: "1", answer: "Port 3773." }])),
      Story.emit(Provider.assistantMessage(t1, "It is port 3773.")),
      Story.emit(Provider.turnCompleted(t1)),

      Story.advance("1 minute"),
      Story.when(
        Thread.send(t1, "Nightly check", { scheduledTaskId: ScheduledTaskId.make("nightly") }),
      ),
      Story.turnStarts(t1, /Nightly check/),
      // The same question again is the same entry, and a schedule's message asks nothing.
      Story.when(Thread.writeBoard(t1, [{ text: "why two  databases?" }, { text: "Is it safe?" }])),
      Story.when(Thread.writeBoard(t1, [{ id: "1", answer: "Port 4000 since today." }])),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, ({ thread, messages }) => {
        assert.deepInclude(thread.board, { open: 2, answered: 1, decided: 0, last: 3 });
        const reply = messages.find((message) => message.role === "assistant")!.id;
        assert.isDefined(reply);
      }),
      Story.board(t1, (entries) => {
        assert.deepEqual(
          entries.map(({ id, askedIn, answer }) => [id, askedIn, answer?.text]),
          [
            ["2", asked, undefined],
            ["3", asked, undefined],
            ["1", asked, "Port 4000 since today."],
          ],
        );
        const [earlier] = entries[2]!.earlier!;
        assert.equal(earlier?.text, "Port 3773.");
        assert.isDefined(earlier?.messageId);
      }),
    );
  });

  it.effect("takes back every change the user can make", () => {
    const story = Story.make({ name: "thread-board-undo" });
    const t1 = Thread.ref("board-undo");
    return story(
      Story.runningTurn(t1, "Which port?"),
      Story.when(Thread.writeBoard(t1, [{ text: "Which port?", answer: "3773" }])),
      Story.when(Thread.writeBoard(t1, [{ id: "1", state: "open" }])),
      Story.projection(t1, ({ thread }) =>
        assert.deepInclude(thread.board, { open: 1, answered: 0 }),
      ),
      Story.when(Thread.writeBoard(t1, [{ id: "1", state: "answered" }])),
      Story.when(Thread.writeBoard(t1, [{ id: "1", state: "removed" }])),
      Story.projection(t1, ({ thread }) =>
        assert.deepInclude(thread.board, { open: 0, answered: 0, removed: 1 }),
      ),
      Story.when(Thread.writeBoard(t1, [{ id: "1", state: "restored" }])),
      Story.board(t1, ([entry]) => {
        assert.equal(entry?.answer?.text, "3773");
        assert.isUndefined(entry?.removedAt);
        assert.lengthOf(entry?.earlier ?? [], 0);
      }),
      Story.when(Thread.writeBoard(t1, [{ id: "9", answer: "x" }])),
      Story.rejected("OrchestratorDispatchError", /no entry "9"/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect(
    "holds what the user picked in a question card, and nothing for a declined card or a skipped question",
    () => {
      const story = Story.make({ name: "thread-board-card" });
      const t1 = Thread.ref("board-card");
      const questions = [
        {
          id: "color",
          header: "Color",
          question: "Which color should the button have?",
          options: [{ label: "Blue", description: "Like the links", value: "blue" }],
        },
        {
          id: "size",
          header: "Size",
          question: "How large should it be?",
          options: [{ label: "Small", description: "Like the others", value: "small" }],
        },
      ];
      return story(
        Story.runningTurn(t1, "make the button"),
        Story.emit(
          Provider.userInputRequest(t1, { id: "skipped", responseMode: "message", questions }),
        ),
        Story.when(Thread.respond(t1, "skipped", { decision: "decline" })),
        Story.projection(t1, ({ thread }) => assert.isUndefined(thread.board)),
        Story.emit(
          Provider.userInputRequest(t1, { id: "color", responseMode: "message", questions }),
        ),
        Story.when(
          Thread.respond(t1, "color", { answers: { color: "blue" }, skippedQuestionIds: ["size"] }),
        ),
        Story.board(t1, (entries) =>
          assert.deepEqual(
            entries.map(({ kind, text, answer, card }) => [kind, text, answer?.text, card?.itemId]),
            [["decision", "Which color should the button have?", "Blue", "item:color"]],
          ),
        ),
        Story.call(Provider.steerTurn, { threadId: t1, text: /Blue|blue/ }),
        Story.succeed(Provider.steerTurn),
        Story.emit(Provider.turnCompleted(t1)),
      );
    },
  );
});
