import { mSource } from "gt-react";
import { EnvironmentId, MessageId, RuntimeRequestId, ThreadId } from "@concordia/contracts";
import { useState, type ReactNode } from "react";
import { detectPastedSecrets } from "@concordia/client-runtime/secret-request";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { useRightPanelStore } from "../../rightPanelStore";
import type { PendingUserInput } from "../../session-logic";
import type { ChatComposerHandle } from "./ChatComposer";
import {
  ComposerPendingUserInputPanel,
  type QuestionClarification,
} from "./ComposerPendingUserInputPanel";
import { type QuestionContext, questionContextParts } from "./questionContext.logic";
import { QuestionContextPage } from "./QuestionContextPage";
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
    <div style={{ width: 390 }}>{contextPage(currentPrompt.questions[0]!)}</div>,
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
  onToggleOption: (questionId: string, optionValue: string) => void,
  currentPrompt = prompt,
  onAskQuestion?: (questionId: string, text: string) => Promise<boolean>,
  clarification?: QuestionClarification,
) {
  return (
    <ComposerPendingUserInputPanel
      pendingUserInputs={[currentPrompt]}
      clarification={clarification}
      cwd={undefined}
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

/** The page with what there is to know about the question. */
function contextPage(
  question: PendingUserInput["questions"][number],
  written?: QuestionContext,
  onLoadWritten: (gapSeamItemId: string | undefined) => void = vi.fn(),
) {
  return (
    <QuestionContextPage
      id="context"
      threadRef={threadRef}
      parts={questionContextParts({ question, written, show: undefined }, mSource)}
      question={question.question}
      evidence={{ messages: [], onExpandImage: vi.fn() }}
      cwd="/repo"
      skills={undefined}
      onLoadWritten={onLoadWritten}
    />
  );
}

const previousMessage = (text: string): QuestionContext => ({
  _tag: "messages",
  messages: [
    {
      id: MessageId.make("previous"),
      text,
      createdAt: new Date(2020, 0, 2, 23, 32).toISOString(),
    },
  ],
});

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
  await using screen = await render(contextPage(currentPrompt.questions[0]!));
  await expect.element(screen.getByText("The deploy is reversible.")).toBeVisible();
  await expect.element(screen.getByText("Assistant", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Go to message" })).toBeVisible();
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
    await using screen = await render(contextPage(currentPrompt.questions[0]!));
    const visible = "echo\\u{0009}before\\u{202E}after\\u{200B}";
    await expect.element(screen.getByText(visible)).toBeVisible();
    await screen.getByRole("button", { name: "Copy command" }).click();
    await expect.poll(() => writeText.mock.calls).toEqual([[visible]]);
    const address = screen.getByText("https://example.test:8443/path").element();
    expect(address.tagName).toBe("BDI");
    expect(address.getAttribute("dir")).toBe("ltr");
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

it("is as tall as its content, and as the chat column at most", async () => {
  const cardIn = (description: string) => (
    <div data-chat-column className="relative h-[600px] w-[500px]">
      <div data-chat-conversation className="h-full" />
      <div data-chat-composer-overlay className="absolute inset-x-0 bottom-0">
        {panel(vi.fn(), {
          ...prompt,
          questions: [
            { ...prompt.questions[0]!, options: [{ label: "Incremental", description }] },
          ],
        })}
        <div className="h-24" />
      </div>
    </div>
  );
  await using screen = await render(cardIn("One module at a time"));
  const region = screen.getByRole("region", { name: "Rollout" });
  await expect.element(region).toBeVisible();
  const card = region.element().closest("[data-question-card]")!;
  const column = card.closest("[data-chat-column]")!.getBoundingClientRect();
  expect(card.clientHeight).toBeLessThan(column.height / 2);
  expect(region.element().scrollHeight).toBe(region.element().clientHeight);

  await screen.rerender(cardIn("One module at a time.\n".repeat(100)));
  await vi.waitFor(() => expect(card.getBoundingClientRect().top).toBe(column.top));
  expect(card.getBoundingClientRect().height).toBe(column.height - 96);
  expect(region.element().scrollHeight).toBeGreaterThan(region.element().clientHeight);
});

it("picks an option with Alt+1 from the answer box while keeping bare digits typing", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(900, 700);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const onToggleOption = vi.fn(() => true);
  await using screen = await render(
    <>
      <div contentEditable data-testid="composer-editor" role="textbox" aria-label="Answer" />
      {panel(onToggleOption)}
    </>,
  );
  const optionButton = screen.getByRole("button", { name: /Incremental/ });
  screen.getByLabelText("Answer").element().focus();
  await expect.element(optionButton.getByText(/^(?:⌥|Alt\+)1$/)).toBeVisible();

  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("");

  await userEvent.keyboard("{Meta>}1{/Meta}{Alt>}{Shift>}1{/Shift}{/Alt}1");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("1");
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

it("takes no key for the question while its context lies over it", async () => {
  const onToggleOption = vi.fn();
  const onAdvance = vi.fn();
  const onSkip = vi.fn();
  const card = (shown: boolean) => (
    <>
      <div contentEditable data-testid="composer-editor" role="textbox" aria-label="Answer" />
      <ComposerPendingUserInputPanel
        pendingUserInputs={[prompt]}
        context={{
          titles: ["Plan"],
          pageId: "context",
          shown,
          onToggle: vi.fn(),
          onChooseOption: vi.fn(),
          page: contextPage(prompt.questions[0]!, previousMessage("The plan.")),
        }}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{ question: { selectedOptionValues: ["Incremental"] } }}
        questionIndex={0}
        onSkip={onSkip}
        onToggleOption={onToggleOption}
        onAdvance={onAdvance}
        onDismiss={vi.fn()}
      />
    </>
  );
  const pressAll = async (place: HTMLElement | null) => {
    if (place) place.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Alt>}1{/Alt}{Alt>}0{/Alt}");
    if (place === null) await userEvent.keyboard("10{Enter}");
  };
  const calls = () => [onToggleOption, onSkip, onAdvance].map((fn) => fn.mock.calls.length);
  await using screen = await render(card(true));
  await pressAll(screen.getByLabelText("Answer").element() as HTMLElement);
  await pressAll(screen.getByRole("region", { name: "Context" }).element() as HTMLElement);
  await pressAll(null);
  expect(calls()).toEqual([0, 0, 0]);
  await screen.rerender(card(false));
  await pressAll(null);
  expect(calls()).toEqual([2, 2, 1]);
});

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

  await userEvent.click(screen.getByTitle("Put the question away and read the chat"));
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
    <div className="flex h-100 flex-col">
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

it("follows links in what the agent wrote as the chat does", async () => {
  using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile");
  await using screen = await render(
    contextPage(
      prompt.questions[0]!,
      previousMessage("[the plan](/repo/docs/plan.md) and [the docs](https://example.test/docs)"),
    ),
  );
  const web = screen.getByRole("link", { name: "the docs" });
  await expect.element(web).toHaveAttribute("href", "https://example.test/docs");
  await screen.getByRole("link", { name: "the plan" }).click();
  await vi.waitFor(() =>
    expect(openFile.mock.lastCall?.slice(0, 2)).toEqual([threadRef, "docs/plan.md"]),
  );
});

it("fetches what the agent wrote once by itself, and again when asked to", async () => {
  const load = vi.fn();
  const written = (context: QuestionContext) => contextPage(prompt.questions[0]!, context, load);
  await using screen = await render(written({ _tag: "notLoaded", gapSeamItemId: "seam" }));
  await vi.waitFor(() => expect(load.mock.calls).toEqual([["seam"]]));

  await screen.rerender(written({ _tag: "loading" }));
  await expect.element(screen.getByText("Loading the message before this question")).toBeVisible();

  await screen.rerender(written({ _tag: "failed" }));
  await screen.getByRole("button", { name: "Try again" }).click();
  expect(load.mock.calls).toEqual([["seam"], [undefined]]);

  await screen.rerender(written(previousMessage("Found **it**.")));
  await expect.element(screen.getByText("it", { exact: true })).toBeVisible();
});

it("shows a reply complete and formatted, and folds the follow-up before it", async () => {
  const exchange = (text: string, reply: string) => ({
    questionId: "question",
    text,
    replies: [reply],
  });
  await using screen = await render(
    panel(vi.fn(), prompt, undefined, {
      exchanges: [
        exchange("What does it cost?", "**Nothing** at all."),
        exchange("Can it be undone?", `Yes, **within a day**.${"\n\nOne more line.".repeat(40)}`),
      ],
      state: "done",
    }),
  );
  const reply = screen.getByText("within a day", { exact: true });
  await expect.element(reply).toBeVisible();
  expect(reply.element().tagName).toBe("STRONG");
  await expect.element(screen.getByText("Nothing", { exact: true })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /Earlier:.*What does it cost/ }).click();
  await expect.element(screen.getByText("Nothing", { exact: true })).toBeVisible();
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
    <>
      {contextPage(evidencePrompt.questions[0]!)}
      {panel(vi.fn(), evidencePrompt)}
    </>,
  );
  await expect.element(screen.getByRole("table", { name: "Rollout comparison" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy command" })).toBeVisible();
  await expect.element(screen.getByText("<b>Recorded only</b>")).toBeVisible();
  await expect
    .element(
      screen.getByRole("button", {
        name: /Incremental.*One module at a time.*Deploy one module first\./,
      }),
    )
    .toBeVisible();
  expect(document.querySelector('img[src*="example.invalid"]')).toBeNull();
});

it("sends only from a chosen option: arrows move the focus, and Enter chooses first", async () => {
  const selected = vi.fn();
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
  const card = (chosen: string[]) => (
    <ComposerPendingUserInputPanel
      pendingUserInputs={[currentPrompt]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{ question: { selectedOptionValues: chosen } }}
      questionIndex={0}
      onToggleOption={selected}
      onAdvance={advanced}
      onDismiss={vi.fn()}
    />
  );
  await using screen = await render(card([]));
  (screen.getByRole("button", { name: /Incremental/ }).element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowDown}");
  expect(selected).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  expect(selected.mock.calls).toEqual([["question", "All at once"]]);
  expect(advanced).not.toHaveBeenCalled();
  await screen.rerender(card(["All at once"]));
  await userEvent.keyboard("{Enter}");
  expect(advanced).toHaveBeenCalledTimes(1);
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
  await using screen = await render(panel(vi.fn(), nativePrompt));
  await expect.element(screen.getByText(/Check this/)).toBeVisible();
  await expect.element(screen.getByText("follow-up")).toBeVisible();
  expect(screen.container.querySelectorAll("img")).toHaveLength(0);
});
