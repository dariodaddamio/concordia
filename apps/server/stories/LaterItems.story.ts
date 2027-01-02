import { assert, describe, it } from "@effect/vitest";
import {
  MAX_OPEN_LATER_ITEMS,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeRequestId,
  type ThreadId,
} from "@concordia/contracts";

import { questionState } from "../src/orchestration-v2/laterItems.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const codexModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" };

/** The open items, and that none of them makes the chat wait. */
const open = (t: ThreadId, expected: ReadonlyArray<string>) =>
  Story.shell(t, (shell) => {
    assert.deepEqual(
      (shell.laterItems ?? []).flatMap((item) => (item.dismissedAt ? [] : [item.prompt])),
      expected,
    );
    assert.isNull(shell.pendingRuntimeRequest);
  });

/** What `pending_request` tells the agent of an item. */
const became = (t: ThreadId, id: string, expected: ReturnType<typeof questionState>) =>
  Story.projection(t, ({ thread, runtimeRequests, turnItems }) => {
    const request = runtimeRequests.find((candidate) => candidate.id === id);
    const card = turnItems.find(
      (item) => item.type === "user_input_request" && item.requestId === id,
    );
    assert(request !== undefined && card?.type === "user_input_request");
    assert.equal(questionState(thread, request, card), expected);
  });

const MERGE = {
  question: "Merge the login fix",
  step: { kind: "do" as const, url: "https://github.com/acme/app/pull/7", merge: true as const },
};
const SIGN_IN = {
  question: "Sign in to the registry",
  step: { kind: "do" as const, command: "npm login --scope=@acme" },
};
/** Names the pull request, but its merge does not do this. */
const DEPLOY = {
  question: "Deploy the login fix",
  step: { kind: "do" as const, command: "npm run deploy", url: MERGE.step.url },
};
const NAME = {
  question: "Which name should the page have?",
  options: [
    { label: "Prices", description: "Like the menu" },
    { label: "Plans", description: "Like the old page" },
  ],
};

/** A step that holds up work. */
const stepNow = (
  t: ThreadId,
  id: string,
  step: { readonly question: string; readonly step: object },
) =>
  Story.emit(
    Provider.userInputRequest(t, {
      id,
      responseMode: "message",
      questions: [
        {
          id: "step",
          header: "To do",
          question: step.question,
          options: [{ label: "Done", description: "You did this." }],
          step: { kind: "do", ...step.step },
        },
      ],
    }),
  );

const quoted = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
/** A map that holds each line once and nothing of the dismissed question. */
const onlyOnce = (...lines: ReadonlyArray<string>) =>
  new RegExp(
    [
      "^# Handoff map",
      `(?![\\s\\S]*${quoted(NAME.question)})`,
      ...[SIGN_IN.question, MERGE.question].map(
        (question) => `(?![\\s\\S]*${quoted(question)}[\\s\\S]*${quoted(question)})`,
      ),
      ...lines.map((line) => `(?=[\\s\\S]*${quoted(line)})`),
    ].join(""),
  );

describe("Spec: Items for when the user has time", () => {
  it.effect(
    "keeps them through messages, a restart and a settle, and delivers an old answer",
    () => {
      const t = Thread.ref("later-lasts");
      return Story.make({ name: "later-lasts" })(
        Story.runningTurn(t, "make the page"),
        Story.when(Thread.putLater(t, "merge", MERGE), Thread.putLater(t, "name", NAME)),
        open(t, [MERGE.question, NAME.question]),
        Story.emit(Provider.turnCompleted(t)),
        Story.shell(t, (shell) => assert.equal(shell.status, "completed")),

        Story.advance("1 minute"),
        Story.when(Thread.send(t, "now the footer")),
        Story.turnStarts(t, /now the footer/),
        Story.emit(Provider.turnCompleted(t)),
        Story.reconcile("shutdown"),
        Story.advance("1 day"),
        Story.reconcile("startup"),
        Story.when(Thread.settle(t)),
        open(t, [MERGE.question, NAME.question]),

        Story.when(Thread.respond(t, "name", { answers: { q: "Prices" } })),
        Story.turnStarts(t, /Which name should the page have\?\nPrices/),
        Story.emit(Provider.turnCompleted(t)),
        open(t, [MERGE.question]),
        became(t, "merge", "open"),
        became(t, "name", "answered"),
        Story.projection(t, ({ turnItems }) => {
          const card = turnItems.find(
            (item) => item.type === "user_input_request" && item.requestId === "name",
          );
          assert(card?.type === "user_input_request");
          assert.deepEqual(card.questionAnswer?.answers, { q: "Prices" });
          assert.isUndefined(card.later);
        }),
        // A sent answer stays as it is.
        Story.when(Thread.respond(t, "name", { answers: { q: "Plans" } })),
        Story.rejected("OrchestratorDispatchError", /already answered/),
      );
    },
  );

  it.effect("goes along to a fresh session, whose map lists each open item once", () => {
    const t = Thread.ref("later-fresh");
    return Story.make({
      name: "later-fresh",
      defaultModel: codexModel,
      providers: { codex: { driver: ProviderDriverKind.make("codex") } },
    })(
      Story.runningTurn(t, "Fill the context"),
      Story.when(
        Thread.putLater(t, "sign-in", SIGN_IN),
        Thread.putLater(t, "merge", MERGE),
        Thread.putLater(t, "name", NAME),
      ),
      Story.when(Thread.dismissQuestion(t, "name")),
      Story.emit(Provider.contextUsage(t, { usedTokens: 195_000, maxTokens: 200_000 })),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.send(t, "Go on")),
      Story.turnStarts(
        t,
        onlyOnce(
          `do when there is time: ${SIGN_IN.question}, ${SIGN_IN.step.command}`,
          `do when there is time: ${MERGE.question}, ${MERGE.step.url}`,
        ),
      ),
      Story.emit(Provider.turnCompleted(t)),
      open(t, [SIGN_IN.question, MERGE.question]),
    );
  });

  it.effect(
    "changes and withdraws them for the agent, and brings back what the user dismissed",
    () => {
      const t = Thread.ref("later-changes");
      return Story.make({ name: "later-changes" })(
        Story.runningTurn(t, "make the page"),
        Story.when(Thread.putLater(t, "name", NAME), Thread.putLater(t, "sign-in", SIGN_IN)),
        Story.when(
          Thread.putLater(
            t,
            "name-2",
            { ...NAME, question: "Prices or Plans?" },
            { replaces: "name" },
          ),
        ),
        open(t, ["Prices or Plans?", SIGN_IN.question]),
        // Another window still shows the old question, so its answer does not count for the new one.
        Story.when(Thread.respond(t, "name", { answers: { q: "Prices" } })),
        Story.rejected("OrchestratorDispatchError", /no longer open/),
        Story.when(Thread.putLater(t, "name-2", NAME, { replaces: "name-2" })),
        Story.rejected("OrchestratorDispatchError", /needs a new request id/),
        open(t, ["Prices or Plans?", SIGN_IN.question]),
        Story.when(Thread.withdrawLater(t, "sign-in")),
        open(t, ["Prices or Plans?"]),
        Story.when(Thread.restoreLater(t, "sign-in")),
        Story.rejected("OrchestratorDispatchError", /cannot be brought back/),

        Story.when(Thread.dismissQuestion(t, "name-2")),
        open(t, []),
        Story.when(Thread.respond(t, "name-2", { answers: { q: "Plans" } })),
        Story.rejected("OrchestratorDispatchError", /no longer open/),
        Story.when(Thread.putLater(t, "name-3", NAME, { replaces: "name-2" })),
        Story.rejected("OrchestratorDispatchError", /answered or dismissed/),
        Story.when(Thread.restoreLater(t, "name-2")),
        open(t, ["Prices or Plans?"]),
        Story.emit(Provider.turnCompleted(t)),
        // A card that repeats the choice after a question back takes the exchange and the draft along.
        Story.when(
          Thread.respond(t, "name-2", {
            clarification: { questionId: "q", text: "What do others say?" },
          }),
        ),
        Story.turnStarts(t, /What do others say\?/),
        Story.when(
          Thread.putLater(
            t,
            "name-4",
            {
              ...NAME,
              question: "Prices or Plans?",
              evidence: { reason: "Most shops say Prices." },
            },
            { replaces: "name-2" },
          ),
        ),
        open(t, ["Prices or Plans?"]),
        // Its stored request counts as resolved, but nobody answered it.
        became(t, "name-2", "withdrawn"),
        Story.projection(t, ({ runtimeRequests, turnItems }) => {
          assert.deepEqual(runtimeRequests.find(({ id }) => id === "name-2")?.repeatedAs, {
            requestId: RuntimeRequestId.make("name-4"),
            questionIds: { q: "q" },
          });
          const card = turnItems.find(
            (item) => item.type === "user_input_request" && item.requestId === "name-4",
          );
          assert(card?.type === "user_input_request");
          assert.equal(card.previousClarification?.text, "What do others say?");
        }),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.respond(t, "name-4", { answers: { q: "Plans" } })),
        Story.turnStarts(t, /Prices or Plans\?\nPlans/),
        Story.emit(Provider.turnCompleted(t)),
      );
    },
  );

  it.effect(
    "leaves steps and items for later to the user, while an agent answers a question that waits",
    () => {
      const t = Thread.ref("later-owner");
      const byAgent = (id: string, answers: Record<string, string>) =>
        Story.when(Thread.respond(t, id, { answers, createdBy: "agent" }));
      return Story.make({ name: "later-owner" })(
        Story.runningTurn(t, "make the page"),
        Story.when(Thread.putLater(t, "sign-in", SIGN_IN), Thread.putLater(t, "name", NAME)),
        stepNow(t, "now", { question: "Merge the base", step: {} }),
        byAgent("now", { step: "Done" }),
        Story.rejected("OrchestratorDispatchError", /Only the user finishes this step/),
        byAgent("sign-in", { q: "Done" }),
        Story.rejected("OrchestratorDispatchError", /Only the user finishes this step/),
        Story.shell(t, (shell) => assert.equal(shell.pendingRuntimeRequest?.id, "now")),
        Story.when(Thread.withdrawLater(t, "now"), Thread.withdrawLater(t, "sign-in")),
        open(t, [NAME.question]),
        Story.emit(Provider.turnCompleted(t)),
        byAgent("name", { q: "Prices" }),
        Story.rejected("OrchestratorDispatchError", /Only the user answers an item for later/),
        Story.when(Thread.respond(t, "name", { decision: "cancel", createdBy: "agent" })),
        Story.rejected("OrchestratorDispatchError", /Only the user answers an item for later/),
        became(t, "name", "open"),
        Story.when(Thread.withdrawLater(t, "name")),
        open(t, []),

        Story.when(Thread.send(t, "now the footer")),
        Story.turnStarts(t, /now the footer/),
        Story.emit(
          Provider.userInputRequest(t, {
            id: "waits",
            responseMode: "message",
            questions: [{ id: "q", header: "Name", ...NAME }],
          }),
        ),
        Story.emit(Provider.turnCompleted(t)),
        byAgent("waits", { q: "Prices" }),
        Story.turnStarts(t, /Which name should the page have\?\nPrices/),
        Story.emit(Provider.turnCompleted(t)),
        became(t, "waits", "answered"),
      );
    },
  );

  it.effect("shows what became of an answer until the user saw its turn end", () => {
    const t = Thread.ref("later-answered");
    const answered = (...expected: ReadonlyArray<string>) =>
      Story.shell(t, (shell) =>
        assert.deepEqual(
          (shell.answeredItems ?? []).map(({ prompt, state }) => `${prompt} ${state}`),
          expected,
        ),
      );
    const answer = (id: string, text: string) =>
      Story.when(Thread.respond(t, id, { answers: { q: text } }));
    return Story.make({
      name: "later-answered",
      continueThreadsAfterServerUpdate: true,
    })(
      Story.runningTurn(t, "make the page"),
      Story.when(
        Thread.putLater(t, "name", NAME),
        Thread.putLater(t, "sign-in", SIGN_IN),
        Thread.putLater(t, "merge", MERGE),
      ),
      Story.emit(Provider.turnCompleted(t)),
      answered(),

      answer("name", "Prices"),
      Story.turnStarts(t, /\nPrices/),
      answered(`${NAME.question} working`),
      Story.when(Thread.resendAnswer(t, "name")),
      Story.rejected("OrchestratorDispatchError", /does not need to be sent again/),
      Story.emit(Provider.turnFailed(t, { message: "The connection was lost" })),
      Story.advance("1 minute"),
      Story.when(Thread.visit(t)),
      answered(`${NAME.question} failed`),
      Story.when(Thread.resendAnswer(t, "name")),
      Story.turnStarts(t, /\nPrices/),
      answered(`${NAME.question} working`),
      Story.advance("1 minute"),
      Story.emit(Provider.turnCompleted(t)),
      answered(`${NAME.question} ended`),
      Story.advance("1 minute"),
      Story.when(Thread.visit(t)),
      answered(),

      // Behind a turn that only starts, the answer waits, and the user takes it back.
      Story.when(Thread.send(t, "now the footer")),
      answer("sign-in", "Done"),
      answered(`${SIGN_IN.question} queued`),
      Story.turnStarts(t, /now the footer/),
      Story.advance("1 minute"),
      Story.when(Thread.cancelQueued(t)),
      answered(`${SIGN_IN.question} unsent`),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.resendAnswer(t, "sign-in")),
      Story.turnStarts(t, /\nDone/),

      // A restart cuts the turn. What goes on with it still works on the answer.
      Story.advance("1 minute"),
      Story.reconcile("startup"),
      Story.turnStarts(t),
      answered(`${SIGN_IN.question} working`),
      Story.advance("1 minute"),
      Story.when(Thread.stop(t)),
      Story.turnInterrupts(t),
      answered(`${SIGN_IN.question} stopped`),
      Story.when(Thread.send(t, "leave it")),
      Story.turnStarts(t, /leave it/),
      answered(),

      // The turn ends before its agent reads the answer, which then starts the next one.
      answer("merge", "Done"),
      Story.call(Provider.steerTurn, { threadId: t }),
      Story.succeed(Provider.steerTurn),
      Story.emit(Provider.steerUpdated(t, { status: "pending" })),
      answered(`${MERGE.question} sent`),
      Story.emit(Provider.turnCompleted(t)),
      Story.turnStarts(t),
      answered(`${MERGE.question} working`),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect("keeps a step that waits when there is no room for it among those for later", () => {
    const t = Thread.ref("later-full");
    const names = Array.from({ length: MAX_OPEN_LATER_ITEMS }, (_, index) => `Step ${index + 1}`);
    const toLater = Thread.putLater(t, "moved", SIGN_IN, { replaces: "now" });
    return Story.make({ name: "later-full" })(
      Story.runningTurn(t, "make the page"),
      ...names.map((question) => Story.when(Thread.putLater(t, question, { question }))),
      stepNow(t, "now", SIGN_IN),
      Story.when(toLater),
      Story.rejected("OrchestratorDispatchError", /already has 12 open items/),
      Story.shell(t, (shell) => {
        assert.equal(shell.pendingRuntimeRequest?.id, "now");
        assert.lengthOf(shell.laterItems ?? [], MAX_OPEN_LATER_ITEMS);
      }),
      Story.when(Thread.withdrawLater(t, names[0]!)),
      Story.when(toLater),
      open(t, [...names.slice(1), SIGN_IN.question]),
    );
  });

  it.effect("tells the agent when it asks for a merge that happened before", () => {
    const t = Thread.ref("later-too-late");
    return Story.make({ name: "later-too-late" })(
      Story.runningTurn(t, "fix the login"),
      Story.when(Thread.pullRequest(t, 7, "linked")),
      Story.when(Thread.putLater(t, "merge", MERGE)),
      Story.emit(Provider.turnCompleted(t)),
      Story.when(Thread.pullRequest(t, 7, "merged", "1969-12-31T00:00:00.000Z")),
      Story.turnStarts(t, /Merge the login fix\nDone: the pull request was merged already\./),
      open(t, []),
      Story.when(Thread.putLater(t, "again", MERGE)),
      Story.rejected("OrchestratorDispatchError", /merged already/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect(
    "closes the step of a pull request that was merged, and wakes only work it held up",
    () => {
      const t = Thread.ref("later-merged");
      return Story.make({ name: "later-merged" })(
        Story.runningTurn(t, "fix the login"),
        Story.when(Thread.pullRequest(t, 7, "linked"), Thread.pullRequest(t, 8, "linked")),
        Story.when(Thread.putLater(t, "merge", MERGE), Thread.putLater(t, "deploy", DEPLOY)),
        stepNow(t, "merge-now", {
          question: "Merge the base",
          step: { url: "https://github.com/acme/app/pull/8", merge: true },
        }),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.pullRequest(t, 7, "merged")),
        Story.shell(t, (shell) => {
          assert.deepEqual(
            shell.laterItems?.map((item) => item.prompt),
            [DEPLOY.question],
          );
          assert.equal(shell.pendingRuntimeRequest?.id, "merge-now");
          assert.equal(shell.status, "completed");
        }),
        became(t, "merge", "done"),
        Story.when(Thread.pullRequest(t, 8, "merged")),
        Story.turnStarts(t, /Merge the base\nDone: the pull request is merged\./),
        Story.emit(Provider.turnCompleted(t)),
        Story.projection(t, ({ thread }) => {
          assert.deepEqual(
            thread.pullRequests?.map((link) => link.snapshot?.state),
            ["merged", "merged"],
          );
        }),
        open(t, [DEPLOY.question]),
      );
    },
  );
});
