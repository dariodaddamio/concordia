import {
  EnvironmentId,
  NodeId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ThreadProjection,
} from "@concordia/contracts";
import { makeThreadRequestsResolvedAnnouncer } from "@concordia/client-runtime/state/thread-requests";
import { AsyncResult } from "effect/reactivity";
import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

vi.mock(import("../ChatMarkdown"), async (importOriginal) => ({
  ...(await importOriginal()),
  default: (({ text }: { text: string }) => <p>{text}</p>) as never,
}));

const respond = vi.hoisted(() => vi.fn());
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: () => respond as never,
}));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  readEnvironmentScope: () => true,
}));

import { act, fakeTimers, render } from "../../../test/render";
import { threadContextRecord } from "@concordia/shared/composerContextReferences";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { threadContextReference } from "../../lib/composerContextRecords";
import { formatInlineContextReference } from "@concordia/client-runtime/composer-editor/inline-context-references";
import { questionAttachmentDraftId } from "../../questionAttachments";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { pendingDraftWork } from "./pendingDraftWork";
import { usePendingThreadRequests, usePendingUserInputDraft } from "./usePendingThreadRequests";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt = {
  requestId: RuntimeRequestId.make("question-navigation"),
  createdAt: "2026-10-09T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live" as const,
  questions: [0, 1, 2].map((index) => ({
    id: `question-${index}`,
    header: `Question ${index + 1}`,
    question: `Choose for question ${index + 1}`,
    options: [{ label: "Incremental", description: "One module at a time" }],
    multiSelect: false,
  })),
};

function questionProjection(threadId: ThreadId, requestIds = ["first", "second"]) {
  const projection = makeThreadProjectionFixture();
  return {
    ...projection,
    thread: { ...projection.thread, id: threadId },
    runtimeRequests: requestIds.map((id) => ({
      id: RuntimeRequestId.make(id),
      nodeId: NodeId.make(id),
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input" as const,
      status: "pending" as const,
      responseCapability: { type: "message" as const },
      createdAt: projection.updatedAt,
      resolvedAt: null,
    })),
    turnItems: requestIds.map((id, ordinal) => ({
      id: TurnItemId.make(id),
      threadId,
      runId: null,
      nodeId: NodeId.make(id),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed" as const,
      title: null,
      startedAt: projection.updatedAt,
      completedAt: projection.updatedAt,
      updatedAt: projection.updatedAt,
      type: "user_input_request" as const,
      requestId: RuntimeRequestId.make(id),
      questions: prompt.questions,
    })),
  } satisfies OrchestrationV2ThreadProjection;
}

interface ProbeProps {
  environmentId: EnvironmentId;
  projection: OrchestrationV2ThreadProjection;
  loading?: boolean;
  supportsOptionWithText?: boolean;
  draftTarget?: DraftId;
}

function useProbeRequests({
  environmentId,
  projection,
  loading = false,
  supportsOptionWithText = true,
  draftTarget,
}: ProbeProps) {
  const promptRef = useRef("");
  const composerRef = useRef(null);
  const requests = usePendingThreadRequests({
    environmentId,
    activeThreadId: projection.thread.id,
    serverProjection: loading ? null : projection,
    supportsQuestionAttachments: false,
    supportsOptionWithText,
    composerDraftTarget: draftTarget ?? { environmentId, threadId: projection.thread.id },
    setComposerDraftPrompt: (target, prompt) =>
      useComposerDraftStore.getState().setPrompt(target, prompt),
    promptRef,
    composerRef,
    setThreadError: () => {},
    turnRunning: false,
    showSentMessage: () => {},
    takeBackSentMessage: () => {},
  });
  const draft = usePendingUserInputDraft({
    environmentId,
    activeThreadId: projection.thread.id,
    activePendingUserInput: requests.activePendingUserInput,
    supportsQuestionAttachments: false,
  });
  return { ...requests, ...draft };
}

let requests: ReturnType<typeof useProbeRequests>;

function PendingRequestsProbe(props: ProbeProps) {
  const state = useProbeRequests(props);
  useLayoutEffect(() => {
    requests = state;
  });
  return null;
}

it("retains answers, selections and question position after leaving chat, including while the projection reloads", async () => {
  using _timers = fakeTimers();
  const environmentId = EnvironmentId.make("remount-environment");
  const projection = questionProjection(threadRef.threadId);
  const probe = (loading = false) => (
    <PendingRequestsProbe environmentId={environmentId} projection={projection} loading={loading} />
  );
  await using screen = await render(probe());
  await act(() =>
    requests.onChangeActivePendingUserInputCustomAnswer("question-0", "Keep my text"),
  );
  await act(() => requests.onAdvanceActivePendingUserInput());
  await act(() => requests.onSelectActivePendingUserInputOption("question-1", "Incremental"));
  await act(() => requests.onAdvanceActivePendingUserInput());
  const expected = {
    activePendingQuestionIndex: 2,
    activePendingDraftAnswers: {
      "question-0": { customAnswer: "Keep my text" },
      "question-1": { selectedOptionValues: ["Incremental"] },
    },
  };
  expect(requests).toMatchObject(expected);

  // New thread and Settings both unmount the chat that owns this hook.
  await screen.rerender(null);
  await screen.rerender(probe());
  expect(requests).toMatchObject(expected);

  await screen.rerender(null);
  await screen.rerender(probe(true));
  expect(requests.activePendingUserInput).toBeNull();
  await screen.rerender(probe());
  expect(requests).toMatchObject(expected);
});

it("adds a checked option to typed text without setting the text aside", async () => {
  const environmentId = EnvironmentId.make("options-with-text-environment");
  const base = questionProjection(threadRef.threadId, ["several"]);
  const projection = {
    ...base,
    turnItems: base.turnItems.map((item) => ({
      ...item,
      questions: [{ ...prompt.questions[0]!, multiSelect: false }],
    })),
  };
  await using _screen = await render(
    <PendingRequestsProbe environmentId={environmentId} projection={projection} />,
  );
  await act(() =>
    requests.onChangeActivePendingUserInputCustomAnswer("question-0", "but not on main"),
  );
  await act(() => requests.onSelectActivePendingUserInputOption("question-0", "Incremental"));
  expect(requests.activePendingProgress?.resolvedAnswer).toEqual([
    "Incremental",
    "but not on main",
  ]);
  const target = { environmentId, threadId: threadRef.threadId };
  expect(useComposerDraftStore.getState().getComposerDraft(target)?.prompt ?? "").toBe("");
});

/** One card with one question, and what answering it sends. */
async function answerCard(
  environment: string,
  request: Partial<OrchestrationV2ThreadProjection["runtimeRequests"][number]>,
  props: Partial<ProbeProps>,
  answer: () => void,
) {
  respond.mockReset().mockResolvedValue(AsyncResult.success({}));
  const base = questionProjection(threadRef.threadId, ["one"]);
  const projection = {
    ...base,
    runtimeRequests: base.runtimeRequests.map((entry) => ({ ...entry, ...request })),
    turnItems: base.turnItems.map((item) => ({ ...item, questions: [prompt.questions[0]!] })),
  };
  await using _screen = await render(
    <PendingRequestsProbe
      {...props}
      environmentId={EnvironmentId.make(environment)}
      projection={projection}
    />,
  );
  await act(() => requests.onSelectActivePendingUserInputOption("question-0", "Incremental"));
  await act(answer);
  await vi.waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
  return respond.mock.calls[0]![0].input.answers;
}

it("takes a question back as the answer without the option that was still chosen", async () => {
  const sent = await answerCard(
    "take-back-environment",
    {
      responseCapability: { type: "message" },
      clarification: { questionId: "question-0", text: "Use neither, wait for May" },
    },
    {},
    () => requests.onAnswerWithAskedText(),
  );
  expect(sent).toEqual({ "question-0": "Use neither, wait for May" });
});

const LIVE = { type: "live" as const, providerSessionId: ProviderSessionId.make("session") };

it.each([
  { to: "an agent's own tool", tool: true, newer: true, sent: ["Incremental", "but not on main"] },
  { to: "an older server", tool: true, newer: false, sent: "Incremental\n\nbut not on main" },
  { to: "an older chat", tool: false, newer: false, sent: ["Incremental", "but not on main"] },
])("sends an option and text to $to as it takes them", async ({ to, tool, newer, sent }) => {
  const answers = await answerCard(
    to,
    tool ? { responseCapability: LIVE } : {},
    { supportsOptionWithText: newer },
    () => {
      requests.onChangeActivePendingUserInputCustomAnswer("question-0", "but not on main");
      requests.onAdvanceActivePendingUserInput();
    },
  );
  expect(answers).toEqual({ "question-0": sent });
});

function QuestionPositionProbe(props: ProbeProps) {
  const state = useProbeRequests(props);
  return (
    <>
      <output>Question {state.activePendingQuestionIndex + 1}</output>
      <button
        type="button"
        onClick={() => state.onSelectActivePendingUserInputOption("question-0", "Incremental")}
      >
        Choose Incremental
      </button>
      <button type="button" onClick={() => state.onAdvanceActivePendingUserInput()}>
        Submit
      </button>
    </>
  );
}

it("stays on an unanswered question or one with pending draft work when the composer submits", async () => {
  const environmentId = EnvironmentId.make("unanswered-environment");
  await using screen = await render(
    <QuestionPositionProbe
      environmentId={environmentId}
      projection={questionProjection(threadRef.threadId)}
    />,
  );
  const submit = screen.getByRole("button", { name: "Submit" });
  await userEvent.click(submit);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Question 1");

  await userEvent.click(screen.getByRole("button", { name: "Choose Incremental" }));
  const questionKey = questionAttachmentDraftId(
    environmentId,
    threadRef.threadId,
    "first",
    "question-0",
  );
  pendingDraftWork.begin(questionKey);
  try {
    await userEvent.click(submit);
    await expect.element(screen.getByRole("status")).toHaveTextContent("Question 1");
  } finally {
    pendingDraftWork.end(questionKey);
  }

  await userEvent.click(submit);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Question 2");
});

function PanelProbe(props: ProbeProps) {
  const state = useProbeRequests(props);
  return (
    <>
      <button type="button">Elsewhere</button>
      <ComposerPendingUserInputPanel
        pendingUserInputs={state.pendingUserInputs}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={state.activePendingDraftAnswers}
        questionIndex={state.activePendingQuestionIndex}
        navigation={{
          position: state.waitingQuestions.before + state.activePendingQuestionIndex + 1,
          total: state.waitingQuestions.total,
          onMove: state.onMoveBetweenPendingQuestions,
        }}
        onToggleOption={state.onSelectActivePendingUserInputOption}
        onAdvance={state.onAdvanceActivePendingUserInput}
        onDismiss={() => {}}
      />
    </>
  );
}

it("chooses with one key and goes on only with Enter, with the focus on the options", async () => {
  await using screen = await render(
    <PanelProbe
      environmentId={EnvironmentId.make("focus-environment")}
      projection={questionProjection(threadRef.threadId)}
    />,
  );
  using _timers = fakeTimers();
  const option = screen.getByRole("button", { name: /Incremental/ });
  option.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("Choose for question 1")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("Choose for question 2")).toBeVisible();
  await expect.element(option).toHaveFocus();
  await expect
    .element(screen.getByRole("group", { name: "Choose for question 2" }))
    .toContainElement(option.element() as HTMLElement);

  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  elsewhere.element().focus();
  await userEvent.keyboard("1");
  await expect.element(option).toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText("Choose for question 2")).toBeVisible();
  await expect.element(elsewhere).toHaveFocus();
});

it("goes back and forth between the questions of two waiting requests without answering one", async () => {
  using _timers = fakeTimers();
  const environmentId = EnvironmentId.make("waiting-environment");
  const projection = questionProjection(threadRef.threadId, ["first", "second"]);
  await using screen = await render(
    <>
      <PanelProbe environmentId={environmentId} projection={projection} />
      <PendingRequestsProbe environmentId={environmentId} projection={projection} />
    </>,
  );
  const next = screen.getByRole("button", { name: "Next question" });
  const previous = screen.getByRole("button", { name: "Previous question" });
  await act(() =>
    requests.onChangeActivePendingUserInputCustomAnswer("question-0", "My own words"),
  );
  await expect.element(screen.getByText("1 of 6")).toBeVisible();

  next.element().focus();
  for (const position of [2, 3, 4]) {
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText(`${position} of 6`)).toBeVisible();
  }
  expect(requests.activePendingUserInput?.requestId).toBe("second");
  // The second request has a card of its own, and the keyboard stays on the button.
  await expect.element(next).toHaveFocus();
  await act(() => requests.onSelectActivePendingUserInputOption("question-0", "Incremental"));

  await userEvent.click(previous);
  await expect.element(screen.getByText("3 of 6")).toBeVisible();
  await userEvent.click(previous);
  await userEvent.click(previous);
  await expect.element(previous).toHaveAttribute("aria-disabled", "true");
  expect(requests.activePendingUserInput?.requestId).toBe("first");
  expect(requests.activePendingDraftAnswers["question-0"]?.customAnswer).toBe("My own words");
  await act(() => requests.onMoveBetweenPendingQuestions(-1));
  for (let step = 0; step < 6; step += 1) {
    await act(() => requests.onMoveBetweenPendingQuestions(1));
  }
  await expect.element(screen.getByText("6 of 6")).toBeVisible();
  expect(requests.activePendingDraftAnswers["question-0"]?.selectedOptionValues).toEqual([
    "Incremental",
  ]);
  expect(requests.activePendingIsResponding).toBe(false);
});

it("isolates drafts by environment, thread and request and discards only resolved requests", async () => {
  using _timers = fakeTimers();
  const environmentId = EnvironmentId.make("scope-environment");
  const projection = questionProjection(threadRef.threadId);
  const scopes = [
    { environmentId, projection },
    { environmentId: EnvironmentId.make("other-environment"), projection },
    { environmentId, projection: questionProjection(ThreadId.make("other-thread")) },
    { environmentId, projection: questionProjection(threadRef.threadId, ["second", "first"]) },
  ];
  await using screen = await render(null);
  const show = (scope: ComponentProps<typeof PendingRequestsProbe>) =>
    screen.rerender(<PendingRequestsProbe {...scope} />);
  for (const [index, scope] of scopes.entries()) {
    await show(scope);
    expect(requests.activePendingQuestionIndex).toBe(0);
    expect(requests.activePendingDraftAnswers["question-0"]?.customAnswer).toBeUndefined();
    await act(() =>
      requests.onChangeActivePendingUserInputCustomAnswer("question-0", `Answer ${index}`),
    );
    await act(() => requests.onAdvanceActivePendingUserInput());
  }

  // "first" was answered on another device.
  await show({
    environmentId,
    projection: {
      ...projection,
      runtimeRequests: projection.runtimeRequests.map((request) =>
        request.id === "first"
          ? { ...request, status: "resolved", resolvedAt: projection.updatedAt }
          : request,
      ),
    },
  });
  expect(requests.activePendingUserInput?.requestId).toBe("second");
  await act(() =>
    makeThreadRequestsResolvedAnnouncer(
      environmentId,
      threadRef.threadId,
    )([
      { id: RuntimeRequestId.make("first"), status: "resolved" },
      { id: RuntimeRequestId.make("second"), status: "pending" },
    ]),
  );
  for (const [index, scope] of scopes.entries()) {
    await show(scope);
    expect(requests.activePendingQuestionIndex).toBe(index === 0 ? 0 : 1);
    expect(requests.activePendingDraftAnswers["question-0"]?.customAnswer).toBe(
      index === 0 ? undefined : `Answer ${index}`,
    );
  }
});

it.each([
  { name: "sets the custom answer's image aside with its text", text: "Maybe this shade", held: 0 },
  { name: "sets an image-only custom answer aside", text: "", held: 0 },
  {
    name: "keeps the custom answer and its image when the composer has no room for it",
    text: "Maybe this shade",
    held: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  },
])("$name when the question is skipped", async ({ text, held }) => {
  using _timers = fakeTimers();
  const environmentId = EnvironmentId.make(
    `displaced-attachments-environment-${held}-${text.length}`,
  );
  const projection = questionProjection(threadRef.threadId, ["displaced"]);
  const threadDraft = { environmentId, threadId: projection.thread.id };
  const questionDraft = questionAttachmentDraftId(
    environmentId,
    projection.thread.id,
    "displaced",
    "question-0",
  );
  await using _screen = await render(
    <PendingRequestsProbe environmentId={environmentId} projection={projection} />,
  );
  if (text) {
    await act(() => requests.onChangeActivePendingUserInputCustomAnswer("question-0", text));
  }
  const image = (id: string) => ({
    type: "image" as const,
    id,
    name: `${id}.png`,
    mimeType: "image/png",
    sizeBytes: 5,
    previewUrl: `blob:${id}`,
    file: new File([id], `${id}.png`, { type: "image/png" }),
  });
  useComposerDraftStore.getState().addImages(
    threadDraft,
    Array.from({ length: held }, (_, index) => image(`held-${index}`)),
  );
  useComposerDraftStore.getState().addImages(questionDraft, [image("shade")]);

  await act(() => requests.onSkipActivePendingUserInput());

  const store = useComposerDraftStore.getState();
  const ids = (draft: typeof threadDraft | typeof questionDraft) =>
    (store.getComposerDraft(draft)?.images ?? []).map(({ id }) => id);
  const moved = held === 0;
  expect(store.getComposerDraft(threadDraft)?.prompt ?? "").toBe(moved ? text : "");
  expect(ids(moved ? threadDraft : questionDraft)).toContain("shade");
  expect(ids(moved ? questionDraft : threadDraft)).not.toContain("shade");
  // What is submitted: nothing, or still the custom answer with its image.
  expect(requests.activePendingDraftAnswers["question-0"]).toMatchObject(
    moved ? { skipped: true, attachmentCount: 0 } : { customAnswer: text, attachmentCount: 1 },
  );
});

it("gives the image back to a custom answer restored with undo, which keeps its thread chip", async () => {
  using _timers = fakeTimers();
  const environmentId = EnvironmentId.make("restored-attachments-environment");
  const projection = questionProjection(threadRef.threadId, ["restored"]);
  const threadDraft = { environmentId, threadId: projection.thread.id };
  const questionDraft = questionAttachmentDraftId(
    environmentId,
    projection.thread.id,
    "restored",
    "question-0",
  );
  const reference = threadContextRecord(
    { environmentId, threadId: ThreadId.make("reference-thread") },
    "Reference work",
  );
  const answer = `Like ${formatInlineContextReference(threadContextReference(reference))}`;
  await using _screen = await render(
    <PendingRequestsProbe environmentId={environmentId} projection={projection} />,
  );
  const store = useComposerDraftStore.getState();
  await act(() => requests.onChangeActivePendingUserInputCustomAnswer("question-0", answer));
  store.setThreadContexts(questionDraft, [reference]);
  store.addImages(questionDraft, [
    {
      type: "image",
      id: "shade",
      name: "shade.png",
      mimeType: "image/png",
      sizeBytes: 5,
      previewUrl: "blob:shade",
      file: new File(["shade"], "shade.png", { type: "image/png" }),
    },
  ]);

  await act(() => requests.onSkipActivePendingUserInput());
  expect(store.getComposerDraft(threadDraft)?.images).toHaveLength(1);
  await act(() => requests.onMoveBetweenPendingQuestions(-1));
  await act(() => requests.onChangeActivePendingUserInputCustomAnswer("question-0", answer));

  expect(store.getComposerDraft(threadDraft)?.images ?? []).toEqual([]);
  expect(store.getComposerDraft(questionDraft)).toMatchObject({
    images: [expect.objectContaining({ id: "shade", previewUrl: "blob:shade" })],
    threadContexts: [reference],
  });
});
