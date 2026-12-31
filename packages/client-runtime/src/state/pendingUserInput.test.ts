import { describe, expect, it } from "vite-plus/test";

import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
  skippedPendingUserInputQuestionIds,
  togglePendingUserInputOptionSelection,
  withoutAskedText,
} from "./pendingUserInput.ts";

const singleSelectQuestion = {
  id: "scope",
  header: "Scope",
  question: "What should the plan target first?",
  options: [
    { label: "Orchestration-first", description: "Focus on orchestration first" },
    { label: "Node.js", description: "Reuse TypeScript" },
  ],
  multiSelect: false,
} as const;

const nativeChoiceQuestion = {
  id: "result",
  header: "Result",
  question: "Which result should be used?",
  options: [
    { value: " first\t", label: "Result", description: "First result" },
    { value: "second", label: "Result", description: "Second result" },
  ],
  allowCustomAnswer: false,
  multiSelect: false,
} as const;

describe("resolvePendingUserInputAnswer", () => {
  it("sends the chosen option and the text beside it", () => {
    const draft = {
      selectedOptionValues: ["Orchestration-first"],
      customAnswer: "Keep the existing envelope for one release",
    };
    expect(resolvePendingUserInputAnswer(singleSelectQuestion, draft)).toEqual([
      "Orchestration-first",
      "Keep the existing envelope for one release",
    ]);
    // A second click takes the choice back, and the text is then the whole answer.
    expect(
      resolvePendingUserInputAnswer(
        singleSelectQuestion,
        togglePendingUserInputOptionSelection(singleSelectQuestion, draft, "Orchestration-first"),
      ),
    ).toBe("Keep the existing envelope for one release");
  });

  it("sends either the empty value or the text, where that is the only option", () => {
    const question = { id: "name", options: [{ label: "Submit empty value", value: "" }] };
    const chosen = togglePendingUserInputOptionSelection(question, undefined, "");
    expect(resolvePendingUserInputAnswer(question, chosen)).toBe("");
    const typed = setPendingUserInputCustomAnswer(question, chosen, "atlas");
    expect(isPendingUserInputOptionSelected(question, typed, "")).toBe(false);
    expect(resolvePendingUserInputAnswer(question, typed)).toBe("atlas");
  });

  it("lets an optional text question stay blank", () => {
    const textQuestion = { id: "notes", options: [] };
    expect(resolvePendingUserInputAnswer({ ...textQuestion, required: false }, undefined)).toBe("");
    expect(
      resolvePendingUserInputAnswer({ ...textQuestion, required: false }, { customAnswer: " " }),
    ).toBe("");
    expect(resolvePendingUserInputAnswer(textQuestion, { customAnswer: " " })).toBeNull();
    expect(
      resolvePendingUserInputAnswer({ ...textQuestion, required: true }, { customAnswer: "" }),
    ).toBeNull();
  });
});

describe("togglePendingUserInputOptionSelection", () => {
  it("selects and removes options with the same label independently", () => {
    const question = { ...nativeChoiceQuestion, multiSelect: true };
    const firstSelected = togglePendingUserInputOptionSelection(question, undefined, " first\t");
    const bothSelected = togglePendingUserInputOptionSelection(question, firstSelected, "second");

    expect(buildPendingUserInputAnswers([question], { result: bothSelected })).toEqual({
      result: [" first\t", "second"],
    });

    const secondSelected = togglePendingUserInputOptionSelection(
      question,
      bothSelected,
      " first\t",
    );
    expect(buildPendingUserInputAnswers([question], { result: secondSelected })).toEqual({
      result: ["second"],
    });
  });

  it("submits raw option values and leaves the draft alone for an unknown option", () => {
    const first = togglePendingUserInputOptionSelection(
      nativeChoiceQuestion,
      undefined,
      " first\t",
    );
    expect(isPendingUserInputOptionSelected(nativeChoiceQuestion, first, " first\t")).toBe(true);
    expect(isPendingUserInputOptionSelected(nativeChoiceQuestion, first, "second")).toBe(false);
    expect(buildPendingUserInputAnswers([nativeChoiceQuestion], { result: first })).toEqual({
      result: " first\t",
    });
    expect(togglePendingUserInputOptionSelection(nativeChoiceQuestion, first, "Result")).toBe(
      first,
    );
  });
});

describe("setPendingUserInputCustomAnswer", () => {
  it("keeps the choice when the text beside it goes to the agent as a question", () => {
    const question = { id: "go", options: [{ label: "Lint" }, { label: "CI" }] };
    const chosen = togglePendingUserInputOptionSelection(question, undefined, "Lint");
    const typed = ["What", "What is it?"].reduce(
      (draft, text) => setPendingUserInputCustomAnswer(question, draft, text),
      chosen,
    );
    expect(buildPendingUserInputAnswers([question], { go: typed })).toEqual({
      go: ["Lint", "What is it?"],
    });
    expect(
      buildPendingUserInputAnswers([question], { go: withoutAskedText(typed, "What is it?") }),
    ).toEqual({ go: "Lint" });
  });

  it("keeps checked options and typed text together, in either order", () => {
    const question = { id: "go", options: [{ label: "Lint" }, { label: "CI" }], multiSelect: true };
    const typedLast = setPendingUserInputCustomAnswer(
      question,
      togglePendingUserInputOptionSelection(question, undefined, "Lint"),
      "but not on main ",
    );
    const checkedLast = togglePendingUserInputOptionSelection(question, typedLast, "CI");
    expect(isPendingUserInputOptionSelected(question, checkedLast, "Lint")).toBe(true);
    expect(buildPendingUserInputAnswers([question], { go: checkedLast })).toEqual({
      go: ["Lint", "CI", "but not on main"],
    });
    // Text still cannot stand in for a required number of options.
    const two = { ...question, required: true, minSelections: 2 };
    expect(buildPendingUserInputAnswers([two], { go: typedLast })).toBeNull();
    expect(buildPendingUserInputAnswers([two], { go: checkedLast })).toEqual({
      go: ["Lint", "CI", "but not on main"],
    });
  });

  it("rejects arbitrary text when the provider only accepts offered options", () => {
    expect(setPendingUserInputCustomAnswer(nativeChoiceQuestion, undefined, "Other")).toEqual({});
    expect(
      buildPendingUserInputAnswers([nativeChoiceQuestion], { result: { customAnswer: "Other" } }),
    ).toBeNull();
    expect(
      buildPendingUserInputAnswers([nativeChoiceQuestion], {
        result: { selectedOptionValues: ["second"], customAnswer: "stale draft" },
      }),
    ).toEqual({ result: "second" });
  });
});

const compatQuestion = {
  id: "compat",
  header: "Compat",
  question: "How strict should compatibility be?",
  options: [{ label: "Keep current envelope", description: "Preserve current wire format" }],
  multiSelect: false,
} as const;

describe("buildPendingUserInputAnswers", () => {
  it("returns a canonical answer map for complete prompts", () => {
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, compatQuestion], {
        scope: { selectedOptionValues: ["Orchestration-first"] },
        compat: { customAnswer: "Keep the current envelope for one release window" },
      }),
    ).toEqual({
      scope: "Orchestration-first",
      compat: "Keep the current envelope for one release window",
    });
  });

  it("sends the other answers when a question is left open on purpose", () => {
    const questions = [singleSelectQuestion, compatQuestion];
    const compat = { customAnswer: "Keep it" };
    expect(buildPendingUserInputAnswers(questions, { compat })).toBeNull();
    const skipped = { scope: { skipped: true }, compat };
    expect(buildPendingUserInputAnswers(questions, skipped)).toEqual({ compat: "Keep it" });
    expect(skippedPendingUserInputQuestionIds(questions, skipped)).toEqual(["scope"]);
    // Nothing is left to send, and an answer takes the skip back.
    expect(
      buildPendingUserInputAnswers(questions, { ...skipped, compat: { skipped: true } }),
    ).toBeNull();
    const chosen = togglePendingUserInputOptionSelection(
      singleSelectQuestion,
      skipped.scope,
      "Node.js",
    );
    expect(buildPendingUserInputAnswers(questions, { scope: chosen, compat })).toEqual({
      scope: "Node.js",
      compat: "Keep it",
    });
  });

  it("answers a multi-select question with no options checked as an empty list", () => {
    const extrasQuestion = {
      id: "extras",
      header: "Extras",
      question: "Which extras do you want?",
      options: [{ label: "Lint" }, { label: "Tests" }, { label: "CI" }],
      multiSelect: true,
    } as const;
    const uncheckedAgain = togglePendingUserInputOptionSelection(
      extrasQuestion,
      togglePendingUserInputOptionSelection(extrasQuestion, undefined, "Lint"),
      "Lint",
    );
    const scope = { selectedOptionValues: ["Node.js"] };

    expect(buildPendingUserInputAnswers([singleSelectQuestion, extrasQuestion], { scope })).toEqual(
      { scope: "Node.js", extras: [] },
    );
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, extrasQuestion], {
        scope,
        extras: uncheckedAgain,
      }),
    ).toEqual({ scope: "Node.js", extras: [] });
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, extrasQuestion], { extras: {} }),
    ).toBeNull();
    expect(
      buildPendingUserInputAnswers([singleSelectQuestion, { ...extrasQuestion, required: true }], {
        scope,
      }),
    ).toBeNull();
  });
});
