import "~/index.css";

import { createRef, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";

vi.mock("~/hooks/useSettings", () => ({
  useEnvironmentIdentificationMode: () => "none",
  useClientSettings: () => false,
}));
vi.mock("../SidebarStageBackdrop", () => ({
  StageBackdropButtonArt: () => null,
  useSidebarStageBackdropVariant: () => null,
}));

import {
  CollapsedComposerStopAction,
  ComposerPrimaryActions,
  type ComposerStopHandle,
} from "./ComposerPrimaryActions";

function setup() {
  return {
    compact: true,
    canOperateThread: true,
    pendingAction: null,
    isRunning: true,
    canInterrupt: true,
    canResume: false,
    isSendBusy: false,
    sendDisabledReason: null,
    isEnvironmentUnavailable: false,
    isPreparingWorktree: false,
    hasSendableContent: false,
    onInterrupt: vi.fn(),
    onResume: vi.fn(),
    onSubmitMessage: vi.fn(),
  } satisfies ComponentProps<typeof ComposerPrimaryActions>;
}

it("keeps Ask disabled without typed text and explains a disabled Answer button", async () => {
  const original = { width: innerWidth, height: innerHeight };
  await page.viewport(1200, 800);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(original.width, original.height),
  };
  await using screen = await render(
    <div className="@container/composer-surface">
      <ComposerPrimaryActions
        {...setup()}
        compact={false}
        pendingAction={{
          questionIndex: 0,
          isLastQuestion: true,
          canAdvance: false,
          isResponding: false,
          isComplete: false,
          explicitAnswer: true,
          onAsk: vi.fn(),
          canAsk: false,
        }}
      />
    </div>,
  );
  const answer = screen.getByRole("button", { name: /^Answer/ });
  await expect.element(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  await expect.element(answer.getByText("Enter", { exact: true })).toBeVisible();
  await expect.element(answer).toBeDisabled();
  (answer.element().parentElement as HTMLElement).focus();
  await expect.element(screen.getByText("Choose an option or type an answer first.")).toBeVisible();
});

it.each(["resume", "draft", "question"] as const)(
  "keeps repeat Stop clicks from reaching the action that replaces it (%s)",
  async (mode) => {
    const props = setup();
    const submit = vi.fn();
    const pendingAction =
      mode === "question"
        ? {
            questionIndex: 0,
            isLastQuestion: true,
            canAdvance: true,
            isResponding: false,
            isComplete: true,
          }
        : null;
    const view = (overrides: Partial<ComponentProps<typeof ComposerPrimaryActions>> = {}) => (
      <form
        style={{ display: "flex", justifyContent: "flex-end", width: "400px" }}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <ComposerPrimaryActions {...props} pendingAction={pendingAction} {...overrides} />
      </form>
    );
    await using screen = await render(view());
    using _timers = fakeTimers();
    const stop = screen
      .getByRole("button", { name: "Stop generation" })
      .element() as HTMLButtonElement;
    const { x, y, width, height } = stop.getBoundingClientRect();
    const target = () =>
      document.elementFromPoint(x + width / 2, y + height / 2)?.closest("button");
    await act(() => stop.click());
    await act(() =>
      (
        screen.getByRole("button", { name: "Stopping", exact: true }).element() as HTMLButtonElement
      ).click(),
    );
    expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
    expect(props.onInterrupt).toHaveBeenCalledTimes(1);
    await screen.rerender(
      view({
        isRunning: false,
        canInterrupt: false,
        canResume: true,
        hasSendableContent: mode === "draft",
      }),
    );
    const action = { resume: "Resume chat", draft: "Submit message", question: "Submit" }[mode];
    expect(screen.getByRole("button", { name: "Stop generation" }).query()).toBeNull();
    expect(target()).toBe(screen.getByRole("button", { name: action, exact: true }).element());
    await act(() => {
      for (let i = 0; i < 20; i++) target()?.click();
    });
    await act(() => vi.advanceTimersByTime(499));
    await act(() => target()?.click());
    expect(props.onResume).not.toHaveBeenCalled();
    expect(props.onSubmitMessage).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTime(1));
    await act(() => target()?.click());
    expect(
      { resume: props.onResume, draft: props.onSubmitMessage, question: submit }[mode],
    ).toHaveBeenCalledTimes(1);
    await screen.rerender(view());
    expect(screen.getByRole("button", { name: "Stop generation" }).element()).toBeEnabled();
  },
);

it("shows a shortcut stop as Stopping without guarding the action that replaces Stop", async () => {
  const props = setup();
  const stopRef = createRef<ComposerStopHandle>();
  await using screen = await render(<ComposerPrimaryActions {...props} stopRef={stopRef} />);
  await act(() => stopRef.current?.requestStop());
  await act(() => stopRef.current?.requestStop());
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  expect(props.onInterrupt).toHaveBeenCalledTimes(1);
  await screen.rerender(
    <ComposerPrimaryActions
      {...props}
      stopRef={stopRef}
      isRunning={false}
      canInterrupt={false}
      canResume
    />,
  );
  await act(() =>
    (screen.getByRole("button", { name: "Resume chat" }).element() as HTMLButtonElement).click(),
  );
  expect(props.onResume).toHaveBeenCalledTimes(1);
});

it("allows retry after ten seconds and protects a late stop", async () => {
  const props = setup();
  await using screen = await render(<ComposerPrimaryActions {...props} />);
  using _timers = fakeTimers();
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await act(() => vi.advanceTimersByTime(9_999));
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  await act(() => vi.advanceTimersByTime(1));
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await screen.rerender(
    <ComposerPrimaryActions {...props} isRunning={false} canInterrupt={false} canResume />,
  );
  await act(() =>
    (screen.getByRole("button", { name: "Resume chat" }).element() as HTMLButtonElement).click(),
  );
  expect(props.onInterrupt).toHaveBeenCalledTimes(2);
  expect(props.onResume).not.toHaveBeenCalled();
});

it("keeps a pending stop when the run id clears and resets it for a different run", async () => {
  const props = setup();
  await using screen = await render(<ComposerPrimaryActions {...props} runId="first" />);
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await screen.rerender(<ComposerPrimaryActions {...props} runId={null} />);
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  await screen.rerender(<ComposerPrimaryActions {...props} runId="second" />);
  expect(screen.getByRole("button", { name: "Stop generation" }).element()).toBeEnabled();
});

it("swaps the collapsed composer's send button for Stop while a turn can be stopped", async () => {
  const onInterrupt = vi.fn();
  const onSend = vi.fn();
  const collapsed = (overrides: { canInterrupt?: boolean; hasSendableContent?: boolean } = {}) => (
    <CollapsedComposerStopAction
      canOperateThread
      canInterrupt={overrides.canInterrupt ?? true}
      runId="run"
      hasSendableContent={overrides.hasSendableContent ?? false}
      isEditingQueuedMessage={false}
      onInterrupt={onInterrupt}
    >
      <button type="button" onClick={onSend}>
        Send message
      </button>
    </CollapsedComposerStopAction>
  );
  await using screen = await render(collapsed({ hasSendableContent: true }));
  await expect.element(screen.getByRole("button", { name: "Send message" })).toBeVisible();
  await screen.rerender(collapsed());
  using _timers = fakeTimers();
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  expect(onInterrupt).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  await screen.rerender(collapsed({ canInterrupt: false }));
  const send = screen.getByRole("button", { name: "Send message" }).element() as HTMLButtonElement;
  await act(() => send.click());
  await act(() => vi.advanceTimersByTime(499));
  await act(() => send.click());
  expect(onSend).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTime(1));
  await act(() => send.click());
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Send message" }).element()).toBe(send);
});

it("asks without submitting the decision and leaves a separate Answer button", async () => {
  const onAsk = vi.fn();
  const onAnswer = vi.fn();
  await using screen = await render(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onAnswer();
      }}
    >
      <ComposerPrimaryActions
        {...setup()}
        pendingAction={{
          questionIndex: 0,
          isLastQuestion: true,
          isResponding: false,
          isComplete: true,
          canAdvance: true,
          canAsk: true,
          explicitAnswer: true,
          onAsk,
        }}
      />
    </form>,
  );
  await screen.getByRole("button", { name: "Ask", exact: true }).click();
  expect(onAsk).toHaveBeenCalledTimes(1);
  expect(onAnswer).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Answer", exact: true }).click();
  expect(onAnswer).toHaveBeenCalledTimes(1);
});

it("has one main button on every question, which sends only from the last one", async () => {
  const pendingAction = {
    questionIndex: 1,
    isLastQuestion: true,
    isResponding: false,
    isComplete: false,
    canAdvance: false,
    explicitAnswer: true,
  };
  const name = /^Answer$/;
  await using screen = await render(
    <ComposerPrimaryActions {...setup()} pendingAction={pendingAction} />,
  );
  await expect.element(screen.getByRole("button", { name })).toBeDisabled();
  await screen.rerender(
    <ComposerPrimaryActions
      {...setup()}
      pendingAction={{ ...pendingAction, isComplete: true, canAdvance: true }}
    />,
  );
  await expect.element(screen.getByRole("button", { name })).toBeEnabled();
  await screen.rerender(
    <ComposerPrimaryActions
      {...setup()}
      pendingAction={{ ...pendingAction, isComplete: true, canAdvance: true, answerCount: 2 }}
    />,
  );
  await expect.element(screen.getByRole("button", { name: "Send 2 answers" })).toBeEnabled();
  await screen.rerender(
    <ComposerPrimaryActions
      {...setup()}
      pendingAction={{
        ...pendingAction,
        isLastQuestion: false,
        canAdvance: true,
        canAsk: true,
        onAsk: vi.fn(),
      }}
    />,
  );
  await expect.element(screen.getByRole("button", { name })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Next" })).toBeEnabled();
});
