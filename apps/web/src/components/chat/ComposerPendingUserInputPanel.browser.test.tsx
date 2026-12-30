import { EnvironmentId, MessageId, RuntimeRequestId, ThreadId } from "@concordia/contracts";
import { useState, type ReactNode } from "react";
import { detectPastedSecrets } from "@concordia/client-runtime/secret-request";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { assistantCitationFromLocation } from "~/lib/assistantCitationNavigation";
import { findAssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { render } from "../../../test/render";
import type { ProviderMentionSkill } from "@concordia/client-runtime/providerSkills";
import { useRightPanelStore } from "../../rightPanelStore";
import type { PendingUserInput } from "../../session-logic";
import ChatMarkdown from "../ChatMarkdown";
import type { ChatComposerHandle } from "./ChatComposer";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import type { QuestionContext } from "./questionContext.logic";
import { useChatShortcuts } from "./useChatShortcuts";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("question-shortcuts"),
  createdAt: "2026-10-31T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "question",
      header: "Rollout",
      question: "How should this ship?",
      options: [{ label: "Incremental", description: "One module at a time" }],
      multiSelect: true,
    },
  ],
};

it("shows how many rows and options remain and clears the indicators at the end", async () => {
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(320, 740);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(originalViewport.width, originalViewport.height),
  };
  const question = prompt.questions[0]!;
  const currentPrompt: PendingUserInput = {
    ...prompt,
    responseMode: "tool",
    questions: [
      {
        ...question,
        question: "Which of these commands may be removed from the example project now?",
        options: Array.from({ length: 16 }, (_, index) => ({
          label: "Option " + (index + 1),
          description: "",
        })),
        evidence: {
          reason:
            "Reason stays above the scroll region. Hardly anyone uses these commands, counting only the example computers that were switched on. Each change can be put back separately.",
          blocks: [
            {
              _tag: "table",
              title: "Recorded uses",
              columns: ["Command", "Uses"],
              rows: Array.from({ length: 20 }, (_, index) => ["command " + index, String(index)]),
            },
          ],
        },
      },
    ],
  };
  await using screen = await render(panel(() => true, undefined, currentPrompt));
  const evidence = screen.getByRole("region", { name: "Evidence", exact: true });
  await expect.element(screen.getByRole("button", { name: /[1-9]\d* more rows?/ })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /[1-9]\d* more options?/ }))
    .toBeVisible();
  const optionHint = screen.getByRole("button", { name: /[1-9]\d* more options?/ }).element();
  const questionPanel = optionHint.closest('[data-slot="collapsible-panel"]')!;
  await expect
    .poll(
      () =>
        optionHint.getBoundingClientRect().bottom - questionPanel.getBoundingClientRect().bottom,
    )
    .toBeLessThanOrEqual(1);
  expect(evidence.element().textContent).not.toContain("Reason stays above");
  await screen.getByRole("button", { name: "Show more" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Show less" }))
    .toHaveAttribute("aria-pressed", "true");
  const viewport = evidence.element();
  viewport.scrollTop = viewport.scrollHeight;
  await expect
    .element(screen.getByRole("button", { name: /\d+ more rows?/ }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: /\d+ more options?/ }))
    .not.toBeInTheDocument();
});

it("shows four compact choices in Show more and reveals the focused choice's details", async () => {
  const original = { width: innerWidth, height: innerHeight };
  await page.viewport(390, 844);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(original.width, original.height),
  };
  const question = prompt.questions[0]!;
  const options = Array.from({ length: 4 }, (_, index) => ({
    label: `Option ${index + 1}`,
    description: `Explanation for choice ${index + 1}.`,
  }));
  const currentPrompt: PendingUserInput = {
    ...prompt,
    questions: [
      {
        ...question,
        options,
        evidence: {
          blocks: [
            {
              _tag: "table",
              title: "Evidence table",
              columns: ["Command"],
              rows: Array.from({ length: 12 }, (_, index) => [`Command ${index + 1}`]),
            },
          ],
        },
      },
    ],
  };
  await using screen = await render(panel(() => true, undefined, currentPrompt));
  await screen.getByRole("button", { name: "Show more", exact: true }).click();
  for (const option of options) {
    await expect
      .element(screen.getByRole("button", { name: option.label, exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText(option.description)).not.toBeInTheDocument();
  }
  await expect
    .element(screen.getByRole("button", { name: /more options/ }))
    .not.toBeInTheDocument();
  (screen.getByRole("button", { name: "Option 4", exact: true }).element() as HTMLElement).focus();
  await expect.element(screen.getByText("Explanation for choice 4.")).toBeVisible();
});

it("keeps column headings visible and counts different evidence below", async () => {
  const question = prompt.questions[0]!;
  const currentPrompt: PendingUserInput = {
    ...prompt,
    responseMode: "tool",
    questions: [
      {
        ...question,
        evidence: {
          blocks: [
            {
              _tag: "table",
              title: "Recorded uses",
              columns: ["Command", "Uses"],
              rows: Array.from({ length: 20 }, (_, index) => ["command " + index, String(index)]),
            },
            { _tag: "command", command: "echo ready", output: "ready" },
            {
              _tag: "quote",
              messageId: MessageId.make("older"),
              quote: "The deploy is ready.",
              source: { author: "assistant", start: 0, prefix: "", suffix: "" },
            },
          ],
        },
      },
    ],
  };
  await using screen = await render(
    <div style={{ width: 650 }}>{panel(() => true, undefined, currentPrompt)}</div>,
  );
  const region = screen.getByRole("region", { name: "Evidence", exact: true }).element();
  const heading = screen.getByRole("columnheader", { name: "Command" }).element();
  await expect
    .element(screen.getByRole("button", { name: /[1-9]\d* more rows?, 1 check, 1 quote/ }))
    .toBeVisible();
  region.scrollTop = 120;
  await expect
    .poll(() => Math.abs(heading.getBoundingClientRect().top - region.getBoundingClientRect().top))
    .toBeLessThanOrEqual(2);
  expect(getComputedStyle(heading).overflowWrap).toBe("normal");
});

it("shows when a question was asked and expands a long clarification in place", async () => {
  vi.setSystemTime(new Date("2026-10-31T08:05:00.000Z"));
  using _restoreClock = { [Symbol.dispose]: () => vi.useRealTimers() };
  const createdAt = "2026-10-31T00:00:00.000Z";
  const reply = "Choose the smaller rollout first. ".repeat(30).trim();
  const currentPrompt: PendingUserInput = {
    ...prompt,
    createdAt,
    dismissible: true,
    previousClarification: { questionId: "question", text: "How much can we roll back?" },
  };
  const card = (replies: ReadonlyArray<string>) => (
    <div style={{ width: 400 }}>
      {panel(() => true, undefined, currentPrompt, undefined, undefined, replies)}
    </div>
  );
  await using screen = await render(card([reply]));
  const time = screen.getByText("Asked 8 hours ago", { exact: true });
  await expect.element(time).toBeVisible();
  expect(time.element().closest("time")?.getAttribute("datetime")).toBe(createdAt);
  await expect
    .element(screen.getByRole("button", { name: "Dismiss question without answering" }))
    .toBeVisible();
  const question = screen.getByText(/How much can we roll back/).element();
  const replyText = screen.getByText(reply, { exact: true }).element();
  expect(
    question.compareDocumentPosition(replyText) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  const showAll = screen.getByRole("button", { name: "Show all" });
  await expect.element(showAll).toBeVisible();
  const collapsedHeight = replyText.getBoundingClientRect().height;
  await showAll.click();
  await expect
    .element(screen.getByRole("button", { name: "Show less" }))
    .toHaveAttribute("aria-expanded", "true");
  expect(replyText.getBoundingClientRect().height).toBeGreaterThan(collapsedHeight);

  await screen.getByRole("button", { name: "Show less" }).click();
  await screen.rerender(card([reply, "Yes, it is free."]));
  const answer = screen.getByText("Yes, it is free.", { exact: true });
  await expect.element(answer).toBeVisible();
  const note = answer.element().parentElement!;
  expect(note.getBoundingClientRect().height).toBeCloseTo(collapsedHeight, 0);
  expect(answer.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    note.getBoundingClientRect().bottom + 1,
  );
  await screen.getByRole("button", { name: "Show all" }).click();
  await expect.poll(() => note.getBoundingClientRect().height).toBeGreaterThan(collapsedHeight * 2);
});

it("stacks labeled table cells at phone width and reports unavailable evidence", async () => {
  const question = prompt.questions[0]!;
  const currentPrompt: PendingUserInput = {
    ...prompt,
    responseMode: "tool",
    questions: [
      {
        ...question,
        evidence: {
          blocks: [
            {
              _tag: "table",
              title: "Recorded uses",
              columns: ["Command", "What it does", "Uses"],
              columnStyles: ["code", "text", "number"],
              rowGroups: [{ beforeRow: 0, label: "Group heading" }],
              rows: [["example", "Shows one row", "4"]],
            },
            { _tag: "quote", messageId: MessageId.make("absent"), quote: "Missing quote" },
            { _tag: "link", label: "Refused link", url: "https://user@invalid.example" },
            { _tag: "pictures", images: [{ attachmentId: "absent", alt: "Missing picture" }] },
          ],
        },
      },
    ],
  };
  await using screen = await render(
    <div style={{ width: 390 }}>{panel(() => true, undefined, currentPrompt)}</div>,
  );
  const table = screen.getByRole("table", { name: "Recorded uses" });
  const row = table.getByRole("row").filter({ hasText: "Shows one row" }).element();
  const cells = row.querySelectorAll("td");
  expect(cells[1]!.getBoundingClientRect().top).toBeGreaterThan(
    cells[0]!.getBoundingClientRect().top,
  );
  expect(cells[0]!.querySelector("code")?.textContent).toBe("example");
  await expect.element(table.getByText("Group heading")).toBeVisible();
  for (const warning of [
    "The agent quoted text that could not be found in this chat.",
    "The agent provided a link that cannot be opened.",
    "Some pictures could not be loaded.",
  ]) {
    await expect.element(screen.getByText(warning)).toBeInTheDocument();
  }
});

function panel(
  onToggleOption: (questionId: string, optionValue: string) => boolean,
  questionContext?: QuestionContext,
  currentPrompt = prompt,
  onAskQuestion?: (questionId: string, text: string) => Promise<boolean>,
  onLoadQuestionContext: (gapSeamItemId: string | undefined) => void = vi.fn(),
  clarificationReplies?: ReadonlyArray<string>,
  cwd?: string,
  chatSkills?: ReadonlyArray<ProviderMentionSkill>,
) {
  return (
    <ComposerPendingUserInputPanel
      pendingUserInputs={[currentPrompt]}
      clarificationReplies={clarificationReplies}
      questionContext={questionContext}
      onLoadQuestionContext={onLoadQuestionContext}
      cwd={cwd}
      chatSkills={chatSkills}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{}}
      questionIndex={0}
      onToggleOption={onToggleOption}
      onAskQuestion={onAskQuestion}
      onAdvance={vi.fn()}
      onDismiss={vi.fn()}
    />
  );
}

it("shows the server-verified quote and its author before the old message is loaded", async () => {
  const question = prompt.questions[0]!;
  const currentPrompt: PendingUserInput = {
    ...prompt,
    responseMode: "tool",
    questions: [
      {
        ...question,
        evidence: {
          blocks: [
            {
              _tag: "quote",
              messageId: MessageId.make("older-message"),
              quote: "The deploy is reversible.",
              source: { author: "assistant", start: 0, prefix: "", suffix: "" },
            },
          ],
        },
      },
    ],
  };
  await using screen = await render(panel(() => true, undefined, currentPrompt));
  await expect.element(screen.getByText("The deploy is reversible.")).toBeVisible();
  await expect.element(screen.getByText("Assistant", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Go to message" })).toBeVisible();
});

it("keeps the option shortcut column still when a choice-only Ask field takes focus", async () => {
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(900, 740);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(originalViewport.width, originalViewport.height),
  };
  const question = prompt.questions[0]!;
  const toggle = vi.fn(() => true);
  await using screen = await render(
    panel(
      toggle,
      undefined,
      {
        ...prompt,
        questions: [{ ...question, allowCustomAnswer: false }],
      },
      async () => true,
    ),
  );
  const option = screen.getByRole("button", { name: /Incremental/ });
  const shortcut = option.getByText(/^1$/);
  await expect.element(shortcut).toBeVisible();
  const column = shortcut.element().parentElement!;
  const width = column.getBoundingClientRect().width;
  screen.getByRole("textbox", { name: "Ask before deciding" }).element().focus();
  await expect.element(option.getByText(/^(?:Alt\+|\u2325)1$/)).toBeVisible();
  expect(column.getBoundingClientRect().width).toBe(width);
  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(toggle).toHaveBeenCalledWith("question", "Incremental");
});

it("routes a key pasted into the choice-only Ask field through paste protection", async () => {
  const question = prompt.questions[0]!;
  const ask = vi.fn(async () => true);
  await using screen = await render(
    <ComposerPendingUserInputPanel
      pendingUserInputs={[{ ...prompt, questions: [{ ...question, allowCustomAnswer: false }] }]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{}}
      questionIndex={0}
      onAskQuestion={ask}
      onToggleOption={() => true}
      onAdvance={vi.fn()}
      onDismiss={vi.fn()}
      onPasteClarification={(event, insertText) => {
        const intercepted = detectPastedSecrets(event.clipboardData.getData("text/plain"));
        if (intercepted === null) return;
        event.preventDefault();
        insertText(intercepted.text);
      }}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Ask before deciding" });
  const clipboard = new DataTransfer();
  clipboard.setData("text/plain", `ghp_${"aB3dEF5gH7jK9mN1".repeat(3).slice(0, 36)}\nCan it wait?`);
  expect(
    input
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
      ),
  ).toBe(false);
  await expect.element(input).toHaveValue("Can it wait?");
  await screen.getByRole("button", { name: "Ask", exact: true }).click();
  expect(ask).toHaveBeenCalledWith("question", "Can it wait?");
});

it("restores choice-only Ask focus after the request succeeds while the field is disabled", async () => {
  const question = prompt.questions[0]!;
  const currentPrompt = { ...prompt, questions: [{ ...question, allowCustomAnswer: false }] };
  const submitted = Promise.withResolvers<boolean>();
  function Fixture() {
    const [responding, setResponding] = useState(false);
    return (
      <>
        <ComposerPendingUserInputPanel
          pendingUserInputs={[currentPrompt]}
          cwd={undefined}
          threadRef={threadRef}
          respondingRequestIds={responding ? [currentPrompt.requestId] : []}
          answers={{}}
          questionIndex={0}
          onAskQuestion={() => {
            setResponding(true);
            return submitted.promise;
          }}
          onToggleOption={() => true}
          onAdvance={vi.fn()}
          onDismiss={vi.fn()}
        />
        <button type="button" onClick={() => setResponding(false)}>
          Re-enable the field
        </button>
      </>
    );
  }
  await using screen = await render(<Fixture />);
  const input = screen.getByRole("textbox", { name: "Ask before deciding" });
  await input.fill("Can it wait?");
  await screen.getByRole("button", { name: "Ask", exact: true }).click();
  await expect.element(input).toBeDisabled();
  submitted.resolve(true);
  await expect.element(input).toHaveValue("");
  await expect.element(input).toBeDisabled();
  await screen.getByRole("button", { name: "Re-enable the field" }).click();
  await expect.element(input).toHaveFocus();
});

it("copies the visible command and isolates the link label from its address", async () => {
  const question = prompt.questions[0]!;
  const currentPrompt: PendingUserInput = {
    ...prompt,
    responseMode: "tool",
    questions: [
      {
        ...question,
        evidence: {
          blocks: [
            { _tag: "command", command: "echo\tbefore\u202Eafter\u200B", output: "" },
            { _tag: "link", label: "Title\u202E", url: "https://example.test:8443/path" },
          ],
        },
      },
    ],
  };
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  try {
    await using screen = await render(panel(() => true, undefined, currentPrompt));
    const visible = "echo\\u{0009}before\\u{202E}after\\u{200B}";
    await expect.element(screen.getByText(visible)).toBeVisible();
    await screen.getByRole("button", { name: "Copy command" }).click();
    await expect.poll(() => writeText.mock.calls).toEqual([[visible]]);
    const address = screen.getByText("(example.test:8443)").element();
    expect(address.tagName).toBe("BDI");
    expect(address.getAttribute("dir")).toBe("ltr");
    expect(address.previousElementSibling?.tagName).toBe("BDI");
  } finally {
    writeText.mockRestore();
  }
});

it.each<{ focus: string; control: ReactNode; toggles: boolean }>([
  { focus: "a page button", control: <button type="button" aria-label="Focused" />, toggles: true },
  {
    focus: "a dialog",
    control: (
      <div role="dialog">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus toggles an option: $toggles",
  async ({ control, toggles }) => {
    const onToggleOption = vi.fn(() => true);
    await using screen = await render(
      <>
        {control}
        {panel(onToggleOption)}
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    screen.getByLabelText("Focused").element().focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
  },
);

it("picks an option with Alt+1 from the answer box while keeping bare digits typing", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(900, 700);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const onToggleOption = vi.fn(() => true);
  await using screen = await render(
    <>
      <button type="button" aria-label="Outside" />
      <div contentEditable data-testid="composer-editor" role="textbox" aria-label="Answer" />
      {panel(onToggleOption)}
    </>,
  );
  const optionButton = screen.getByRole("button", { name: /Incremental/ });
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();

  screen.getByLabelText("Answer").element().focus();
  await expect.element(optionButton.getByText(/^(?:⌥|Alt\+)1$/)).toBeVisible();

  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("");

  await userEvent.keyboard("{Meta>}1{/Meta}{Alt>}{Shift>}1{/Shift}{/Alt}1");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("1");

  screen.getByLabelText("Outside").element().focus();
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();
});

it.each<{ focus: string; html: string; nested?: boolean; typed: string; toggles: boolean }>([
  {
    focus: "a file editor",
    html: '<div data-focus contenteditable="true"></div>',
    typed: "1",
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus inside a shadow root toggles an option: $toggles",
  async ({ html, nested, typed, toggles }) => {
    const onToggleOption = vi.fn(() => true);
    await using screen = await render(
      <>
        <div data-testid="shadow-host" />
        {panel(onToggleOption)}
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    let root = screen.getByTestId("shadow-host").element().attachShadow({ mode: "open" });
    if (nested)
      root = root.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
    root.innerHTML = html;
    const focused = root.querySelector<HTMLElement>("[data-focus]")!;
    focused.focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
    expect("value" in focused ? focused.value : focused.textContent).toBe(typed);
  },
);

function PanelWithChatShortcuts({
  composerKeys,
  onToggleOption,
}: {
  composerKeys: string[];
  onToggleOption: (questionId: string, optionValue: string) => boolean;
}) {
  useChatShortcuts({
    enabled: true,
    keybindings: [],
    scriptKeybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
      modelPickerOpen: false,
    }),
    threadFindActive: false,
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          composerKeys.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });
  return (
    <>
      <div tabIndex={0} aria-label="Timeline">
        Timeline
      </div>
      {panel(onToggleOption)}
    </>
  );
}

it("lets active option digits answer the question before type-to-focus types into the composer", async () => {
  const composerKeys: string[] = [];
  const onToggleOption = vi.fn(() => true);
  await using screen = await render(
    <PanelWithChatShortcuts composerKeys={composerKeys} onToggleOption={onToggleOption} />,
  );
  await expect.element(screen.getByText("Incremental")).toBeVisible();

  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("12a");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a"]);

  await userEvent.click(screen.getByTitle("Hide the question and its options"));
  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("1");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a", "1"]);
});

it("shows the next question from the top after the previous one was scrolled", async () => {
  const tallQuestion = (index: number) => ({
    id: `tall-${index}`,
    header: `Topic ${index + 1}`,
    question: `Question ${index + 1} text`,
    options: Array.from({ length: 12 }, (_, option) => ({
      label: `Option ${index + 1}.${option + 1}`,
      recommended: option === 0,
      description: "A description long enough to make the card taller than its scroll area.",
    })),
    multiSelect: false,
  });
  const tallPrompt: PendingUserInput = { ...prompt, questions: [tallQuestion(0), tallQuestion(1)] };
  const tallPanel = (questionIndex: number) => (
    <div style={{ height: 400 }}>
      <ComposerPendingUserInputPanel
        pendingUserInputs={[tallPrompt]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={questionIndex}
        navigation={{ position: questionIndex + 1, total: 2, onMove: vi.fn() }}
        onToggleOption={vi.fn(() => true)}
        onAdvance={vi.fn()}
        onDismiss={vi.fn()}
      />
    </div>
  );
  await using screen = await render(tallPanel(0));
  await expect.element(screen.getByText("Question 1 text")).toBeVisible();
  await expect
    .element(
      screen.getByText(
        "This agent needs an answer to each of these 2 questions. They are sent together.",
      ),
    )
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /Option 1.1.*recommended/ }))
    .toBeVisible();
  const viewport = screen.getByRole("region", { name: "Topic 1" }).element();
  expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
  viewport.scrollTop = viewport.scrollHeight;
  expect(viewport.scrollTop).toBeGreaterThan(0);

  await screen.rerender(tallPanel(1));
  await expect.element(screen.getByText("Question 2 text")).toBeInTheDocument();

  const current = screen.getByRole("region", { name: "Topic 2" }).element();
  expect(current.scrollTop).toBe(0);
});

it("lists text typed into an earlier question before the last one sends it too", async () => {
  const first = { ...prompt.questions[0]!, id: "first", header: "Rollout", multiSelect: false };
  const last = { ...first, id: "last", header: "Release" };
  const card = (typed: string) => (
    <ComposerPendingUserInputPanel
      pendingUserInputs={[{ ...prompt, questions: [first, last] }]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{
        first: { customAnswer: typed },
        last: { selectedOptionValues: ["Incremental"] },
      }}
      questionIndex={1}
      navigation={{ position: 2, total: 2, onMove: vi.fn() }}
      onToggleOption={vi.fn(() => true)}
      onAdvance={vi.fn()}
      onDismiss={vi.fn()}
    />
  );
  await using screen = await render(card("not sure yet"));
  await expect.element(screen.getByText("“not sure yet”")).toBeVisible();
  await screen.rerender(card(""));
  await expect.element(screen.getByText("Question 1 still needs an answer.")).toBeVisible();
  await expect.element(screen.getByText("Rollout")).not.toBeInTheDocument();
});

const previousMessage = (text: string, id = "previous"): QuestionContext => ({
  _tag: "messages",
  messages: [
    { id: MessageId.make(id), text, createdAt: new Date(2020, 0, 2, 23, 32).toISOString() },
  ],
});
const contextHeading = /^The message before this question, .*11:32 PM/;

it.each([
  ["Claude", { responseCapability: "live", supportsClarification: true }],
  ["Codex", { responseCapability: "message", responseMode: "message" }],
  ["ACP", { responseCapability: "live", supportsClarification: false }],
] satisfies ReadonlyArray<readonly [string, Partial<PendingUserInput>]>)(
  "offers the previous message as Markdown, collapsed, on a %s question without evidence",
  async (_provider, shape) => {
    const currentPrompt: PendingUserInput = {
      ...prompt,
      ...shape,
      questions: [{ ...prompt.questions[0]!, allowCustomAnswer: false }],
    };
    const card = (text: string) =>
      panel(
        () => true,
        previousMessage(text),
        currentPrompt,
        async () => true,
      );
    await using screen = await render(
      card("Deploy in **two** steps ![chart](https://example.invalid/chart.png)"),
    );
    const heading = screen.getByRole("button", { name: contextHeading });
    await expect.element(heading).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("two", { exact: true })).not.toBeInTheDocument();
    const answer = screen.getByRole("textbox", { name: "Ask before deciding" });
    await answer.fill("Can it wait?");

    heading.element().focus();
    await userEvent.keyboard("{Enter}");

    await expect.element(screen.getByText("two", { exact: true })).toBeVisible();
    expect(screen.getByText("two", { exact: true }).element().tagName).toBe("STRONG");
    expect(screen.container.querySelectorAll("img")).toHaveLength(0);
    await expect.element(answer).toHaveValue("Can it wait?");
    await screen.rerender(card("Deploy in **three** steps"));
    await expect.element(screen.getByText("three", { exact: true })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("three", { exact: true })).not.toBeInTheDocument();
  },
);

it("opens the previous message in the chat from its rendered opening", async () => {
  await using screen = await render(
    panel(() => true, previousMessage("## Plan\n\nDeploy in **two** steps", "plan-message")),
  );
  await screen.getByRole("button", { name: contextHeading }).click();
  await screen.getByRole("button", { name: "Go to message" }).click();
  await vi.waitFor(() =>
    expect(assistantCitationFromLocation(screen.router!.state.location.href)).toMatchObject({
      ...threadRef,
      messageId: "plan-message",
      text: expect.stringMatching(/^Plan\s+Deploy in two steps$/),
    }),
  );
});

it("follows links in the previous message as the chat does", async () => {
  using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile");
  const context = previousMessage(
    "[the plan](/repo/docs/plan.md) and [the docs](https://example.test/docs)",
  );
  await using screen = await render(
    panel(() => true, context, prompt, undefined, undefined, undefined, "/repo"),
  );
  await screen.getByRole("button", { name: contextHeading }).click();
  const web = screen.getByRole("link", { name: "the docs" });
  await expect.element(web).toHaveAttribute("href", "https://example.test/docs");
  await screen.getByRole("link", { name: "the plan" }).click();
  await vi.waitFor(() =>
    expect(openFile.mock.lastCall?.slice(0, 2)).toEqual([threadRef, "docs/plan.md"]),
  );
});

it.each([
  ["only a web link", "[The docs](https://example.test/docs)", "The docs"],
  ["only a workspace link", "[the plan](/repo/docs/plan.md)", "the plan"],
  ["a skill in it", "Run $deploy-checks before the migration", /^Run .* before the migration$/],
  ["a picture first", "![chart](https://example.invalid/chart.png)\n\nTwo steps", "Two steps"],
  [
    "a picture the chat could not load in the middle",
    "One step\n\n![chart](https://example.invalid/chart.png)\n\nTwo steps",
    /^One step[^]*Two steps$/,
  ],
  [
    "an insight first",
    "`★ Insight ─────`\nIndexes come last\n`─────────────`\n\nTwo steps",
    /Indexes come last/,
  ],
])("highlights the message it jumps to when that has %s", async (_name, text, highlighted) => {
  const skills = [{ name: "deploy-checks", path: "/skills/deploy-checks" }];
  const chat = (
    <div data-assistant-citation-viewport="">
      <div
        data-assistant-citation-source="linked"
        data-assistant-citation-environment={threadRef.environmentId}
        data-assistant-citation-thread={threadRef.threadId}
      >
        <ChatMarkdown
          text={text}
          renderInsights
          cwd="/repo"
          threadRef={threadRef}
          skills={skills}
        />
      </div>
    </div>
  );
  await using screen = await render(
    <>
      {chat}
      {panel(
        () => true,
        previousMessage(text, "linked"),
        prompt,
        undefined,
        undefined,
        undefined,
        "/repo",
        skills,
      )}
    </>,
  );
  if (text.includes(".invalid")) {
    await expect.element(screen.getByText(/Image unavailable/)).toBeVisible();
  }
  await screen.getByRole("button", { name: contextHeading }).click();
  await screen.getByRole("button", { name: "Go to message" }).click();
  await vi.waitFor(() => {
    const citation = assistantCitationFromLocation(screen.router!.state.location.href);
    const found = citation && findAssistantCitationSourceAnchor(document, citation);
    expect(found?.range.toString()).toEqual(
      typeof highlighted === "string" ? highlighted : expect.stringMatching(highlighted),
    );
  });
});

it.each([
  [390, "light"],
  [390, "dark"],
  [1200, "light"],
  [1200, "dark"],
])("keeps a long previous message inside the card at %i px in %s mode", async (width, theme) => {
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, 800);
  document.documentElement.classList.toggle("dark", theme === "dark");
  await using _restore = {
    [Symbol.asyncDispose]: async () => {
      document.documentElement.classList.remove("dark");
      await page.viewport(originalViewport.width, originalViewport.height);
    },
  };
  const text = Array.from({ length: 200 }, (_, index) => `${index + 1}. ${"step".repeat(60)}`);
  await using screen = await render(panel(() => true, previousMessage(text.join("\n"))));
  await screen.getByRole("button", { name: contextHeading }).click();
  const region = screen.getByRole("region", { name: contextHeading }).element();
  expect(region.scrollHeight).toBeGreaterThan(region.clientHeight);
  expect(region.scrollWidth).toBe(region.clientWidth);
  expect(document.documentElement.scrollWidth).toBe(width);
  await expect.element(screen.getByRole("button", { name: /Incremental/ })).toBeInViewport();
});

it("keeps the question answerable while its previous message is missing", async () => {
  const load = vi.fn();
  const toggle = vi.fn(() => true);
  const card = (context: QuestionContext) => panel(toggle, context, prompt, undefined, load);
  await using screen = await render(card({ _tag: "none" }));
  await expect
    .element(screen.getByText("The agent wrote nothing before this question."))
    .toBeVisible();

  await screen.rerender(card({ _tag: "notLoaded", gapSeamItemId: "seam" }));
  await expect.element(screen.getByText("This message is further up in the chat")).toBeVisible();
  screen.getByRole("button", { name: "Load earlier messages" }).element().focus();
  await userEvent.keyboard("{Enter}");
  expect(load).toHaveBeenLastCalledWith("seam");

  await screen.rerender(card({ _tag: "loading" }));
  await expect.element(screen.getByText("Loading the message before this question")).toBeVisible();
  await userEvent.keyboard("1");
  expect(toggle).toHaveBeenCalledWith("question", "Incremental");

  await screen.rerender(card({ _tag: "failed" }));
  await expect
    .element(screen.getByText("Couldn't load the message before this question"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(load).toHaveBeenLastCalledWith(undefined);

  await screen.rerender(card(previousMessage("Found it.")));
  await expect.element(screen.getByRole("button", { name: contextHeading })).toHaveFocus();
});

it("renders evidence as plain text and exposes a copy action for recorded commands", async () => {
  const evidencePrompt: PendingUserInput = {
    ...prompt,
    responseMode: "tool",
    questions: [
      {
        ...prompt.questions[0]!,
        question: "Choose your rollout <img src=https://example.invalid/auto-load>",
        evidence: {
          reason: "It affects the next deploy.",
          blocks: [
            {
              _tag: "command",
              command: "echo first\necho second",
              output: "<b>Recorded only</b>",
            },
            {
              _tag: "table",
              title: "Rollout comparison",
              columns: ["Choice", "Risk"],
              rows: [["Incremental", "Low"]],
            },
          ],
          options: [
            { value: "Incremental", meaning: "Deploy one module first.", recommended: true },
          ],
        },
      },
    ],
  };
  await using screen = await render(
    panel(
      vi.fn(() => true),
      previousMessage("Earlier context"),
      evidencePrompt,
    ),
  );
  await expect.element(screen.getByRole("region", { name: "Evidence" })).toBeVisible();
  await expect
    .element(screen.getByRole("table", { name: "Rollout comparison" }))
    .toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Copy command" })).toBeInTheDocument();
  await expect.element(screen.getByText("<b>Recorded only</b>")).toBeInTheDocument();
  await expect
    .element(
      screen.getByRole("button", {
        name: /Incremental.*One module at a time.*Deploy one module first\./,
      }),
    )
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: contextHeading }))
    .not.toBeInTheDocument();
  expect(document.querySelector('img[src*="example.invalid"]')).toBeNull();
});

it("selects single options with arrows without submitting when an explicit answer is required", async () => {
  const selected = vi.fn(() => true);
  const advanced = vi.fn();
  const currentPrompt = {
    ...prompt,
    questions: [
      {
        ...prompt.questions[0]!,
        multiSelect: false,
        options: [
          { label: "Incremental", description: "One module at a time" },
          { label: "All at once", description: "One deploy" },
        ],
      },
    ],
  };
  await using screen = await render(
    <ComposerPendingUserInputPanel
      pendingUserInputs={[currentPrompt]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{}}
      questionIndex={0}
      explicitAnswer
      onToggleOption={selected}
      onAdvance={advanced}
      onDismiss={vi.fn()}
    />,
  );
  (screen.getByRole("button", { name: /Incremental/ }).element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowDown}");
  expect(selected).toHaveBeenCalledWith("question", "All at once");
  expect(advanced).not.toHaveBeenCalled();
});

it("keeps native question markup and previews from loading inline media", async () => {
  const nativePrompt: PendingUserInput = {
    ...prompt,
    questions: [
      {
        ...prompt.questions[0]!,
        question:
          "Check this ![chart](https://example.invalid/chart.png) <img src=https://example.invalid/raw.png>",
        options: [
          {
            label: "Wait",
            description: "Wait for the analysis",
            preview: "![follow-up](https://example.invalid/preview.png)",
          },
        ],
      },
    ],
  };
  await using screen = await render(
    panel(
      vi.fn(() => true),
      undefined,
      nativePrompt,
    ),
  );
  await expect.element(screen.getByText(/Check this/)).toBeVisible();
  await expect.element(screen.getByText("follow-up")).toBeVisible();
  expect(screen.container.querySelectorAll("img")).toHaveLength(0);
});
