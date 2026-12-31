import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ThreadId } from "@concordia/contracts";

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

const MERGE = {
  question: "Merge the login fix",
  step: { kind: "do" as const, url: "https://github.com/acme/app/pull/7" },
};
const SIGN_IN = {
  question: "Sign in to the registry",
  step: { kind: "do" as const, command: "npm login --scope=@acme" },
};
const NAME = {
  question: "Which name should the page have?",
  options: [
    { label: "Prices", description: "Like the menu" },
    { label: "Plans", description: "Like the old page" },
  ],
};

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
          Thread.putLater(t, "name", { ...NAME, question: "Prices or Plans?" }, { replaces: true }),
        ),
        open(t, ["Prices or Plans?", SIGN_IN.question]),
        Story.when(Thread.withdrawLater(t, "sign-in")),
        open(t, ["Prices or Plans?"]),
        Story.when(Thread.restoreLater(t, "sign-in")),
        Story.rejected("OrchestratorDispatchError", /cannot be brought back/),

        Story.when(Thread.dismissQuestion(t, "name")),
        open(t, []),
        Story.when(Thread.respond(t, "name", { answers: { q: "Plans" } })),
        Story.rejected("OrchestratorDispatchError", /no longer open/),
        Story.when(Thread.putLater(t, "name", NAME, { replaces: true })),
        Story.rejected("OrchestratorDispatchError", /answered or dismissed/),
        Story.when(Thread.restoreLater(t, "name")),
        open(t, ["Prices or Plans?"]),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.respond(t, "name", { answers: { q: "Plans" } })),
        Story.turnStarts(t, /Prices or Plans\?\nPlans/),
        Story.emit(Provider.turnCompleted(t)),
      );
    },
  );

  it.effect(
    "closes the step of a pull request that was merged, and wakes only work it held up",
    () => {
      const t = Thread.ref("later-merged");
      return Story.make({ name: "later-merged" })(
        Story.runningTurn(t, "fix the login"),
        Story.when(Thread.pullRequest(t, 7, "linked"), Thread.pullRequest(t, 8, "linked")),
        Story.when(Thread.putLater(t, "merge", MERGE), Thread.putLater(t, "sign-in", SIGN_IN)),
        Story.emit(
          Provider.userInputRequest(t, {
            id: "merge-now",
            responseMode: "message",
            questions: [
              {
                id: "step",
                header: "To do",
                question: "Merge the base",
                options: [{ label: "Done", description: "You did this." }],
                step: { kind: "do", url: "https://github.com/acme/app/pull/8" },
              },
            ],
          }),
        ),
        Story.emit(Provider.turnCompleted(t)),
        Story.when(Thread.pullRequest(t, 7, "merged")),
        Story.shell(t, (shell) => {
          assert.deepEqual(
            shell.laterItems?.map((item) => item.prompt),
            [SIGN_IN.question],
          );
          assert.equal(shell.pendingRuntimeRequest?.id, "merge-now");
          assert.equal(shell.status, "completed");
        }),
        Story.when(Thread.pullRequest(t, 8, "merged")),
        Story.turnStarts(t, /Merge the base\nDone: the pull request is merged\./),
        Story.emit(Provider.turnCompleted(t)),
        Story.projection(t, ({ thread }) => {
          assert.deepEqual(
            thread.pullRequests?.map((link) => link.snapshot?.state),
            ["merged", "merged"],
          );
        }),
        open(t, [SIGN_IN.question]),
      );
    },
  );
});
