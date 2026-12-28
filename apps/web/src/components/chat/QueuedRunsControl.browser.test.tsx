import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadState } from "@concordia/client-runtime/state/threads";
import { RunId } from "@concordia/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, type Atom, AtomRegistry } from "effect/reactivity";
import { createRef, Profiler, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  threadState: null as unknown as Atom.Writable<AsyncResult.AsyncResult<EnvironmentThreadState>>,
  workflow: null as unknown,
  commandResult: undefined as unknown,
  commandCalls: 0,
  commandInputs: [] as unknown[],
}));

vi.mock(import("@concordia/client-runtime/state/thread-workflows"), async (importOriginal) => ({
  ...(await importOriginal()),
  deriveThreadQueueWorkflowState: (() => state.workflow) as never,
}));

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The linked environment is connected, but its thread is not in the loaded shell.
  useQuietThreadShell: ((target: { readonly environmentId: string } | null) =>
    target === null || target.environmentId === "environment:linked"
      ? null
      : { title: "Release lead" }) as never,
}));

vi.mock(import("../../state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: ((environmentId: string | null) =>
    environmentId === "environment:linked" ? { environmentId } : null) as never,
}));

vi.mock(import("../../state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({
    data: { tasks: [{ id: "task:webhook", title: "PR dispatcher" }] },
  })) as never,
}));

// The thread detail atoms are real, fed by one state atom the test writes.
vi.mock(import("../../state/threads"), async (importOriginal) => {
  const { createEnvironmentThreadDetailAtoms, EMPTY_ENVIRONMENT_THREAD_STATE } =
    await import("@concordia/client-runtime/state/threads");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const { makeThreadProjectionFixture } = await import("../../test-fixtures");
  state.threadState = Atom.make<AsyncResult.AsyncResult<EnvironmentThreadState>>(
    AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some(makeThreadProjectionFixture()),
    }),
  ).pipe(Atom.keepAlive);
  return {
    ...(await importOriginal()),
    environmentThreadDetails: createEnvironmentThreadDetailAtoms(() => state.threadState),
  };
});

vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => async (target: { readonly input: unknown }) => {
    state.commandCalls += 1;
    state.commandInputs.push(target.input);
    return state.commandResult;
  }) as never,
}));

vi.mock(import("../../assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrls: ((_environmentId: never, resources: ReadonlyArray<{ attachmentId: string }>) =>
    resources.map((resource) => `https://assets.test/${resource.attachmentId}`)) as never,
}));

import "~/index.css";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@concordia/client-runtime/state/threads";

import { act, render as renderUi } from "../../../test/render";
import { makeStreamingTimelineFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import { QueuedRunsControl, type QueuedRunsControlHandle } from "./QueuedRunsControl";

function setup() {
  state.workflow = null;
  state.commandResult = undefined;
  state.commandCalls = 0;
  state.commandInputs = [];
}

const baseProps = {
  canOperateThread: true,
  environmentId: "environment:test" as never,
  optimisticMessages: [],
  threadId: "thread:test" as never,
  editingRunId: null,
  editBlockedReason: null,
  onEditQueuedRun: () => undefined,
  onCancelEdit: () => undefined,
  timestampFormat: "locale",
  onOpenThread: () => undefined,
  onImageExpand: () => undefined,
} satisfies ComponentProps<typeof QueuedRunsControl>;

async function renderQueue(props: Partial<ComponentProps<typeof QueuedRunsControl>> = {}) {
  return renderUi(<QueuedRunsControl {...baseProps} {...props} />);
}

it("does not re-render while assistant text streams into the thread", async () => {
  setup();
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "Run the tests next",
        attachments: [],
      },
    ],
  };
  const base = makeThreadProjectionFixture();
  // Each delta replaces only the streaming reply; every other item keeps its identity.
  const timeline = makeStreamingTimelineFixture().visibleTurnItems;
  const thread = (text: string, done = false) => {
    const items = timeline.map((entry) =>
      entry.item.type === "assistant_message" && entry.item.streaming
        ? {
            ...entry,
            item: done
              ? { ...entry.item, text, streaming: false, status: "completed" as const }
              : { ...entry.item, text },
          }
        : entry,
    );
    return AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({
        ...base,
        turnItems: items.map(({ item }) => item),
        visibleTurnItems: items,
      }),
    });
  };
  const registry = AtomRegistry.make();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => registry.dispose());
  registry.set(state.threadState, thread("Hel"));
  let renders = 0;
  await using _screen = await renderUi(
    <RegistryContext.Provider value={registry}>
      <Profiler id="queue" onRender={() => (renders += 1)}>
        <QueuedRunsControl {...baseProps} />
      </Profiler>
    </RegistryContext.Provider>,
  );
  await expect.element(page.getByText("Run the tests next", { exact: true })).toBeVisible();
  const settled = renders;

  await act(() => registry.set(state.threadState, thread("Hello")));
  await act(() => registry.set(state.threadState, thread("Hello there")));
  expect(renders).toBe(settled);

  await act(() => registry.set(state.threadState, thread("Hello there", true)));
  expect(renders).toBeGreaterThan(settled);
});

it("keeps the send shortcut without sending while editing the first queued message", async () => {
  setup();
  const firstRunId = RunId.make("run:first");
  const secondRunId = RunId.make("run:second");
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: firstRunId, userMessageId: "message:first" },
        text: "First follow up",
        attachments: [],
        stopBlocksPromotion: false,
      },
      {
        run: { id: secondRunId, userMessageId: "message:second" },
        text: "Second follow up",
        attachments: [],
        stopBlocksPromotion: false,
      },
    ],
  };
  const ref = createRef<QueuedRunsControlHandle>();
  await using screen = await renderQueue({ ref, editingRunId: firstRunId });

  await expect.element(page.getByText("First follow up", { exact: true })).toBeVisible();
  expect(ref.current?.steerNext(false)).toBe(true);
  expect(state.commandCalls).toBe(0);

  await screen.rerender(<QueuedRunsControl {...baseProps} ref={ref} editingRunId={secondRunId} />);
  await act(async () => {
    expect(ref.current?.steerNext(false)).toBe(true);
  });
  expect(state.commandCalls).toBe(1);
  const handle = page.getByRole("button", { name: "Move queued message 2 of 2" });
  await screen.rerender(<QueuedRunsControl {...baseProps} />);
  await expect.element(handle).toBeEnabled();
  await screen.rerender(<QueuedRunsControl {...baseProps} canOperateThread={false} />);
  await expect.element(handle).not.toBeInTheDocument();
});

it("shows a queued code fragment with its first line's indentation", async () => {
  setup();
  const fragment = "  retries: 3\n  timeout: 30";
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: false,
    queuedRuns: [
      {
        run: { id: RunId.make("run:indented"), userMessageId: "message:indented" },
        text: fragment,
        attachments: [],
        stopBlocksPromotion: false,
      },
    ],
  };
  await using _screen = await renderQueue();

  const bubble = page.getByText("retries: 3", { exact: false });
  await expect.element(bubble).toBeVisible();
  expect(bubble.element().textContent).toBe(fragment);
});

const QUEUE = ["one", "two", "three", "four"];
const queueOf = (names: ReadonlyArray<string>) => ({
  activeRun: { id: "run:active" },
  canPromoteToSteer: false,
  queuedRuns: names.map((name) => ({
    run: { id: RunId.make(`run:${name}`), userMessageId: `message:${name}` },
    // A tall message among one-line ones.
    text: name === "two" ? `Message two${"\nmore".repeat(12)}` : `Message ${name}`,
    attachments: [],
    stopBlocksPromotion: false,
  })),
});
const acceptedAt = (sequence: number) => AsyncResult.success({ sequence });
const reorderInput = (name: string, before: string | null) => ({
  threadId: "thread:test",
  runId: `run:${name}`,
  beforeRunId: before === null ? null : `run:${before}`,
});

/** The queue with all its messages shown, and a way for the server to change it. */
async function renderMovableQueue() {
  setup();
  state.workflow = queueOf(QUEUE);
  const registry = AtomRegistry.make();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => registry.dispose());
  const ui = (
    <RegistryContext.Provider value={registry}>
      <QueuedRunsControl {...baseProps} />
    </RegistryContext.Provider>
  );
  stack.use(await renderUi(ui));
  await page.getByRole("button", { name: "Show all 4 queued" }).click();
  await expect.element(handleOf("four")).toBeVisible();
  const owned = stack.move();
  return {
    serverQueue: (names: ReadonlyArray<string>, sequence = 0) =>
      act(() => {
        state.workflow = queueOf(names);
        registry.set(
          state.threadState,
          AsyncResult.success<EnvironmentThreadState>({
            ...EMPTY_ENVIRONMENT_THREAD_STATE,
            data: Option.some({ ...makeThreadProjectionFixture(), runs: [] }),
            sequence,
          }),
        );
      }),
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

const rowOf = (name: string) =>
  document.querySelector<HTMLElement>(`[data-queued-run="run:${name}"]`)!;
const handleOf = (name: string) => page.elementLocator(rowOf(name).querySelector("button")!);
const shownOrder = () =>
  [...document.querySelectorAll<HTMLElement>("[data-queued-run]")].map((row) =>
    row.dataset.queuedRun!.replace("run:", ""),
  );
const announced = () => document.querySelector("[data-queue-move-announcement]")!.textContent;

function pointer(type: string, clientY: number) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: type === "pointermove" ? -1 : 0,
    buttons: type === "pointerup" ? 0 : 1,
    clientX: 10,
    clientY,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
  });
}

/** Presses a message's handle and holds it just past the middle of another. */
async function dragOver(name: string, target: string) {
  const handle = rowOf(name).querySelector("button")!;
  const row = rowOf(name).getBoundingClientRect();
  const over = rowOf(target).getBoundingClientRect();
  const y = handle.getBoundingClientRect().top + 4;
  const down = over.top > row.top;
  const middle = (over.top + over.bottom) / 2;
  const to = y + (down ? middle - row.bottom + 6 : middle - row.top - 6);
  await act(() => void handle.dispatchEvent(pointer("pointerdown", y)));
  await act(() => void document.dispatchEvent(pointer("pointermove", y + (down ? 6 : -6))));
  await act(() => void document.dispatchEvent(pointer("pointermove", to)));
  return () => act(() => void document.dispatchEvent(pointer("pointerup", to)));
}

it("drops a dragged message in its place with one command and no jump back", async () => {
  await using queue = await renderMovableQueue();
  let answer = (_: unknown) => {};
  state.commandResult = new Promise((resolve) => (answer = resolve));

  const release = await dragOver("one", "three");
  expect(state.commandCalls).toBe(0);
  await release();
  expect(shownOrder()).toEqual(["two", "three", "one", "four"]);
  expect(state.commandInputs).toEqual([reorderInput("one", "four")]);

  await act(() => answer(acceptedAt(7)));
  expect(shownOrder()).toEqual(["two", "three", "one", "four"]);
  await queue.serverQueue(["two", "three", "one", "four"], 7);
  await queue.serverQueue(["four", "two", "three", "one"], 8);
  expect(shownOrder()).toEqual(["four", "two", "three", "one"]);
});

it("lets go of a move that another window's move overtook before the answer", async () => {
  await using queue = await renderMovableQueue();
  let answer = (_: unknown) => {};
  state.commandResult = new Promise((resolve) => (answer = resolve));
  await (
    await dragOver("one", "three")
  )();
  await queue.serverQueue(["four", "one", "two", "three"], 7);
  expect(shownOrder()).toEqual(["two", "three", "one", "four"]);
  await act(() => answer(acceptedAt(7)));
  expect(shownOrder()).toEqual(["four", "one", "two", "three"]);
});

it("keeps showing the last of two moves until the server has both", async () => {
  await using queue = await renderMovableQueue();
  state.commandResult = acceptedAt(6);
  await (
    await dragOver("one", "three")
  )();
  state.commandResult = acceptedAt(7);
  await (
    await dragOver("four", "two")
  )();
  await queue.serverQueue(["two", "three", "one", "four"], 6);
  expect(shownOrder()).toEqual(["four", "two", "three", "one"]);
  await queue.serverQueue(["four", "two", "three", "one"], 7);
  expect(shownOrder()).toEqual(["four", "two", "three", "one"]);
});

it("keeps a later move when the server refuses an earlier one", async () => {
  await using _queue = await renderMovableQueue();
  let refuse = (_: unknown) => {};
  state.commandResult = new Promise((resolve) => (refuse = resolve));
  await (
    await dragOver("one", "three")
  )();
  state.commandResult = new Promise(() => {});
  await (
    await dragOver("four", "two")
  )();
  await act(() => refuse(AsyncResult.failure(Cause.fail(new Error("Queue is locked")))));
  expect(shownOrder()).toEqual(["four", "two", "three", "one"]);
});

it("returns a message to its place when the server refuses the move", async () => {
  await using _queue = await renderMovableQueue();
  state.commandResult = AsyncResult.failure(Cause.fail(new Error("Queue is locked")));

  await (
    await dragOver("four", "one")
  )();
  expect(state.commandInputs).toEqual([reorderInput("four", "one")]);
  await vi.waitFor(() => expect(shownOrder()).toEqual(QUEUE));
});

it("cancels a drag with Escape and sends nothing", async () => {
  await using _queue = await renderMovableQueue();
  const release = await dragOver("one", "four");
  await userEvent.keyboard("{Escape}");
  await release();
  expect(shownOrder()).toEqual(QUEUE);
  expect(announced()).toBe("Not moved. Still at position 1 of 4.");
  expect(state.commandCalls).toBe(0);
});

it("cancels a touch drag with Escape without letting the chat stop its turn", async () => {
  await using _queue = await renderMovableQueue();
  const handle = rowOf("one").querySelector("button")!;
  const clientY = handle.getBoundingClientRect().top + 4;
  const touches = [new Touch({ identifier: 1, target: handle, clientX: 10, clientY })];
  await act(
    () =>
      void handle.dispatchEvent(
        new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches }),
      ),
  );
  await vi.waitFor(() => expect(announced()).toBe("Picked up. Position 1 of 4."));
  // The chat stops its turn on an Escape that reaches the window unclaimed.
  const claimed = vi.fn();
  window.addEventListener("keydown", (event) => claimed(event.defaultPrevented), { once: true });
  await userEvent.keyboard("{Escape}");
  expect(announced()).toBe("Not moved. Still at position 1 of 4.");
  expect(claimed).toHaveBeenCalledWith(true);
});

it("moves the held message when the queue changes during a drag", async () => {
  await using queue = await renderMovableQueue();
  state.commandResult = acceptedAt(1);
  const release = await dragOver("two", "four");
  await queue.serverQueue([...QUEUE, "five"]);
  await release();
  expect(state.commandInputs).toEqual([reorderInput("two", "five")]);
});

it("moves nothing when the held message leaves the queue", async () => {
  await using queue = await renderMovableQueue();
  const release = await dragOver("one", "three");
  await queue.serverQueue(["two", "three", "four"]);
  await release();
  expect(announced()).toBe("This message can no longer be moved.");
  expect(shownOrder()).toEqual(["two", "three", "four"]);
  expect(state.commandCalls).toBe(0);

  // The keyboard grab has no sensor to cancel, and the next message is free to move.
  await act(() => rowOf("two").querySelector("button")!.focus());
  await userEvent.keyboard("{Enter}{ArrowDown}");
  await queue.serverQueue(["three", "four"]);
  await userEvent.keyboard("{Enter}");
  expect(state.commandCalls).toBe(0);
});

it("moves a message from the keyboard past tall and short ones", async () => {
  await using _queue = await renderMovableQueue();
  state.commandResult = acceptedAt(1);
  await act(() => rowOf("one").querySelector("button")!.focus());

  await userEvent.keyboard(" {ArrowDown}");
  expect(shownOrder()).toEqual(["two", "one", "three", "four"]);
  expect(announced()).toBe("Position 2 of 4.");
  await userEvent.keyboard("{Escape}");
  expect(shownOrder()).toEqual(QUEUE);
  expect(state.commandCalls).toBe(0);

  await userEvent.keyboard("{Enter}{ArrowDown}{ArrowDown}{Enter}");
  expect(state.commandInputs).toEqual([reorderInput("one", "four")]);
  expect(document.activeElement).toBe(rowOf("one").querySelector("button"));
  expect(announced()).toBe("Moved to position 3 of 4.");
});

it("moves a message to the bottom from its handle's menu", async () => {
  await using _queue = await renderMovableQueue();
  state.commandResult = acceptedAt(1);
  await handleOf("one").click();
  await expect.element(page.getByRole("menuitem", { name: "Move to top" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Move to bottom" }).click();
  expect(state.commandInputs).toEqual([reorderInput("one", null)]);
  expect(shownOrder()).toEqual(["two", "three", "four", "one"]);
});

it("sends nothing for a keyboard drop without a step after another window reorders", async () => {
  await using queue = await renderMovableQueue();
  await act(() => rowOf("two").querySelector("button")!.focus());
  await userEvent.keyboard("{Enter}");
  await queue.serverQueue(["one", "three", "four", "two"]);
  await userEvent.keyboard("{Enter}");
  expect(state.commandCalls).toBe(0);
  expect(shownOrder()).toEqual(["one", "three", "four", "two"]);
});
