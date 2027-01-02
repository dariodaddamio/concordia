import { createMemoryHistory } from "@tanstack/react-router";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@concordia/client-runtime/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  WS_METHODS,
  type DecisionCommandRunResult,
  type ModelSelection,
  type OrchestrationV2QuestionEvidence,
  type OrchestrationV2ThreadLaunchInput,
  type ScopedThreadRef,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type OrchestrationV2TurnItem,
  type WsServerRefreshProvidersRpc,
  type OrchestrationV2UserInputQuestion,
  ProviderSessionId,
  type ReviewPiece,
} from "@concordia/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@concordia/contracts/settings";
import { entryById } from "@concordia/shared/reviewCard";
import { textDigest } from "@concordia/shared/textDigest";
import { decisionCommandVersion } from "@concordia/shared/decisionCommand";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { POPUP_COMMAND_NAMES, POPUP_COMMANDS } from "~/components/chat/popupCommands";
import { DraftId, readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  readReviewDraft,
  reviewDraftKey,
  updateReviewItemDraft,
} from "~/components/review/reviewDrafts";
import { startMainAppLocationTracking } from "~/components/sidebar/mainAppLocation";
import { getRouter } from "~/router";
import { readThreadTurnItems } from "~/state/entities";
import { buildAskAboutPullRequestHandoff } from "~/components/pullRequest/pullRequestDetail.logic";
import { writeHandoffToComposer } from "~/components/pullRequest/usePullRequestActions";
import { UsageAccountRow } from "~/components/usage/UsageAccountRow";
import { resolveChatUsageAccount } from "~/components/usage/usageAccounts.logic";
import { openUsagePopup } from "~/components/usage/usagePopupStore";
import { openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import {
  APP_UP_TO_DATE,
  CLAUDE_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  stubDesktopUpdater,
  updateFakeThread,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { act, render, stubGlobal } from "../../test/render";

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // Sending verifies each ready upload still exists on the server.
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

// One input event, where typing a key at a time takes seconds on a loaded CI runner.
const insertText = (text: string) => cdp().send("Input.insertText", { text });

/** Holds every call to `method` until `release`, then ends it with `end`, until disposed. */
class LaunchRefused extends Schema.TaggedError<LaunchRefused>()("LaunchRefused", {}) {}

function holdRpc<Input>(method: string, end: Effect.Effect<never, Error>) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: Input[] = [];
  const answer = answerRpc(method, (input: Input) => {
    calls.push(input);
    return Effect.promise(() => held).pipe(Effect.andThen(end));
  });
  return { calls, release, [Symbol.dispose]: () => answer[Symbol.dispose]() };
}

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Null runs the real compression; a test sets it to hold an image in preparation.
const compression = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock(import("~/lib/imageCompression"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    prepareImageForAttachment: async (...args) => {
      await compression.gate;
      return actual.prepareImageForAttachment(...args);
    },
  };
});

it("a new draft does not load its reserved thread before the server lists it", async () => {
  using _environment = installFakeEnvironment([]);
  using fetchSpy = vi.spyOn(globalThis, "fetch");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-27443");
  const threadId = ThreadId.make("thread-27443");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, { threadId });

  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  // The shell snapshot has arrived once the sidebar lists the project, so the connection is up.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const threadRequests = fetchSpy.mock.calls
    .map(([input]) => String(input instanceof Request ? input.url : input))
    .filter((url) => url.includes(`/api/orchestration/threads/${threadId}/`));
  // A 404 here marks the thread deleted, and the view never loads it once the send creates it.
  expect(threadRequests).toEqual([]);
});

it("a first New worktree send reaches launch while Git status is pending", async () => {
  using _environment = installFakeEnvironment([]);
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  using launch = holdRpc<OrchestrationV2ThreadLaunchInput>(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    Effect.fail(new LaunchRefused()),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-git-status-pending");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-git-status-pending"),
      envMode: "worktree",
      workspaceExplicit: true,
    });
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await insertText("Start without waiting for status");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
  expect(launch.calls[0]?.workspaceStrategy).toEqual({ type: "worktree" });
  const projectCheck = page.getByText("Check project and base branch", { exact: true }).first();
  await expect.element(projectCheck).toBeVisible();
  const setup = page.getByRole("region", { name: "Worktree setup" });
  await expect.element(setup.getByText("Check out files")).toBeVisible();
  await expect.element(setup.getByText("Start agent")).toBeVisible();
  await userEvent.click(setup.getByRole("button", { name: "Details" }));
  await expect.element(setup.getByText("Project", { exact: true })).toBeVisible();
  launch.release();
  await expect.element(projectCheck).not.toBeInTheDocument();
  await expect.element(editor).toHaveTextContent("Start without waiting for status");
});

it.each(["image only", "text with an image"] as const)(
  "a failed first send (%s) keeps the new draft and lets the user copy any failed message text",
  async (kind) => {
    using _environment = installFakeEnvironment([]);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const slug = kind.replaceAll(" ", "-");
    const draftId = DraftId.make(`draft-${slug}-refused`);
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
        threadId: ThreadId.make(`thread-${slug}-refused`),
      });
    // A refusal fails at once; an interrupted launch would wait for a reconnect and be resent.
    using launch = holdRpc(
      ORCHESTRATION_V2_WS_METHODS.launchThread,
      Effect.fail(new LaunchRefused()),
    );
    const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    });
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    // The send needs the project, which arrives with the shell snapshot.
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    // Each case starts blank, so the pasted image sits beside the text rather than inline.
    expect(editor.element().textContent).toBe("");
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
    if (kind === "text with an image") await insertText("Describe this");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
    await userEvent.keyboard("next draft");
    await expect.element(editor).toHaveTextContent("next draft");
    launch.release();

    await expect.element(page.getByText("Message not sent")).toBeVisible();
    await expect.element(editor).toHaveTextContent("next draft");
    if (kind === "image only") {
      // With no text there is nothing to copy.
      expect(page.getByText("Copy message", { exact: true }).query()).toBeNull();
      return;
    }

    const copied = new DataTransfer();
    using _copyText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async (text) => {
        copied.setData("text/plain", text);
      });
    using _copy = vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
      for (const item of items) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type.startsWith("image/")) copied.items.add(new File([blob], "shot.png", { type }));
          else copied.setData(type, await blob.text());
        }
      }
    });
    await page.getByRole("button", { name: "Copy message", exact: true }).click();
    await vi.waitFor(() => expect(copied.getData("text/plain")).toContain("Describe this"));
    await editor.click();
    await act(() =>
      editor
        .element()
        .dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }),
        ),
    );
    expect(editor.element().textContent).toContain("Describe this");
    await vi.waitFor(() =>
      expect(page.getByRole("img", { name: "shot.png" }).elements()).toHaveLength(1),
    );
  },
);

it.each(["new", "existing"] as const)(
  "Enter while an image compresses shows a cancellable banner, cancels on edit or Esc, and still sends after leaving a %s thread",
  async (kind) => {
    const thread = threadWithHistory(`upload-wait-${kind}`, 1);
    const other = threadWithHistory(`upload-wait-other-${kind}`, 1);
    using _environment = installFakeEnvironment(kind === "existing" ? [thread, other] : [other], {
      acceptCommands: true,
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const draftId = DraftId.make(`draft-upload-wait-${kind}`);
    if (kind === "new") {
      useComposerDraftStore
        .getState()
        .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
          threadId: thread.id,
        });
    }
    using launch = holdRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, Effect.interrupt);
    const router = getRouter(
      createMemoryHistory({
        initialEntries: [kind === "new" ? `/draft/${draftId}` : `/${ENVIRONMENT_ID}/${thread.id}`],
      }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    });
    const compressed = Promise.withResolvers<void>();
    compression.gate = compressed.promise;
    using _compression = { [Symbol.dispose]: () => (compression.gate = null) };
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );

    // Enter arms the send and shows the banner plus a disabled spinner button.
    await userEvent.keyboard("check image{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    const waitingButton = page.getByRole("button", { name: "Sending when ready", exact: true });
    await expect.element(waitingButton).toBeDisabled();
    await expect.element(waitingButton).toHaveAttribute("aria-busy", "true");

    // Typing disarms the queued send and keeps the edit.
    await userEvent.keyboard(" now");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();
    await expect.element(editor).toHaveTextContent("check image now");

    // Enter arms again; Esc cancels cleanly.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();

    // Enter arms again; leaving the thread still sends once the image is ready.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
    await expect.element(page.getByText(`Answer 0 for upload-wait-other-${kind}.`)).toBeVisible();

    compressed.resolve();
    await vi.waitFor(() => {
      if (kind === "new") {
        expect(launch.calls).toHaveLength(1);
      } else {
        expect(dispatchedCommands()).toContainEqual(
          expect.objectContaining({
            type: "message.dispatch",
            threadId: thread.id,
            attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
          }),
        );
      }
    });
    launch.release();
  },
);

it("a file picked after the phone composer collapses still attaches", async () => {
  const thread = threadWithHistory("thread-40993", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(390, 844);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  using _uploads = acceptAttachmentUploads();
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
  const input = document.querySelector<HTMLInputElement>(
    'form[data-chat-composer-form] input[type="file"]',
  );
  expect(input).not.toBeNull();

  // Opening the native picker blurs the editor, which collapses the phone composer.
  (editor.element() as HTMLElement).blur();
  await expect.element(page.getByRole("button", { name: "Attach files" })).not.toBeInTheDocument();
  const files = new DataTransfer();
  files.items.add(new File([PNG], "picked.png", { type: "image/png" }));
  input!.files = files.files;
  input!.dispatchEvent(new Event("change", { bubbles: true }));

  await expect.element(page.getByRole("img", { name: "picked.png" })).toBeVisible();
});

it("a stashed prompt ending in a file chip restores with the chip", async () => {
  using _environment = installFakeEnvironment([]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-28338");
  const drafts = useComposerDraftStore.getState();
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    threadId: ThreadId.make("thread-28338"),
  });
  drafts.setPrompt(draftId, "Check [package.json](package.json) ");
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const chip = page.getByRole("button", { name: "Preview package.json" });
  await expect.element(chip).toBeVisible();
  // The stash shortcut is a no-op until the shell snapshot lists the project.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");
  await expect.element(chip).not.toBeInTheDocument();
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");

  await vi.waitFor(() => expect(editor.element().textContent).toContain("Check"));
  expect(editor.element().textContent).not.toContain("[package.json](package.json)");
  await expect.element(chip).toBeVisible();
});

// regression: #52584 "Ask a question" left the caret before the pull request chip, so `/` opened no menu
it("a draft opened with a pull request chip starts with the caret after the chip", async () => {
  using _environment = installFakeEnvironment([]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  // Mirrors "Ask a question": open a new draft, then write the handoff once navigation resolves.
  const draftId = DraftId.make("draft-52584");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-52584"),
    });
  await act(async () => {
    await router.navigate({ to: "/draft/$draftId", params: { draftId } });
    writeHandoffToComposer(
      draftId,
      buildAskAboutPullRequestHandoff({
        number: 7,
        title: "Change README",
        url: "https://github.com/acme/widgets/pull/7",
        headBranch: "feature",
        baseBranch: "main",
        state: "open",
        isDraft: false,
      }),
    );
  });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor.getByRole("button", { name: /#7/ })).toBeVisible();
  await expect.element(editor).toHaveFocus();

  await insertText("/");
  // Typed text belongs after the chip; before it, `/` touches the chip's link and reads as a path.
  await vi.waitFor(() => expect(editor.element().textContent?.trimEnd().endsWith("/")).toBe(true));
});

it("a rejected send leaves the timeline when a new draft was typed meanwhile", async () => {
  const thread = threadWithHistory("rejected-send", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Failed prompt{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  await expect.element(page.getByText("Failed prompt")).toBeVisible();
  await userEvent.keyboard("Next draft");

  await rejectPendingCommand("Attachment 'sample.png' cannot be sent.");

  await expect.element(page.getByText("Attachment 'sample.png' cannot be sent.")).toBeVisible();
  await expect.element(page.getByText("Failed prompt")).not.toBeInTheDocument();
  expect(editor.element().textContent).toContain("Next draft");
});

function withOpenQuestion(
  history: ReturnType<typeof threadWithHistory>,
  requestId: RuntimeRequestId,
  precedingMessages?: ReadonlyArray<{
    readonly messageId: MessageId;
    readonly end: number;
    readonly digest: string;
  }>,
) {
  const nodeId = NodeId.make("node:composer-decision");
  const at = DateTime.makeUnsafe("2026-04-20T00:00:00.000Z");
  return {
    ...history,
    runtimeRequests: [
      {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: at,
        resolvedAt: null,
      },
    ],
    items: [
      ...history.items,
      {
        id: TurnItemId.make("item:composer-decision"),
        threadId: history.id,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: history.items.length + 1,
        status: "waiting",
        title: null,
        startedAt: at,
        completedAt: null,
        updatedAt: at,
        type: "user_input_request",
        requestId,
        responseMode: "message",
        ...(precedingMessages === undefined ? {} : { precedingMessages }),
        questions: [
          { id: "release", header: "Release", question: "When should we release?", options: [] },
        ],
      },
    ],
  } as const;
}

it.each(["Ask", "Answer"] as const)(
  "routes the %s shortcut through the real chat composer",
  async (action) => {
    const requestId = RuntimeRequestId.make("request:composer-decision");
    const thread = withOpenQuestion(
      threadWithHistory(`decision-${action.toLowerCase()}`, 1),
      requestId,
    );
    using _environment = installFakeEnvironment([thread], { acceptCommands: true });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, { router: false });
    await expect.element(page.getByText("When should we release?")).toBeVisible();
    await userEvent.click(page.getByTestId("composer-editor"));
    // A rhetorical question is still an answer: only the key decides.
    const text = action === "Ask" ? "Tell me if the rollout is reversible" : "Why not tomorrow?";
    await insertText(text);
    await userEvent.keyboard(action === "Ask" ? "{Control>}{Enter}{/Control}" : "{Enter}");
    await vi.waitFor(() =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({
          type: "runtime-request.respond",
          threadId: thread.id,
          requestId,
          ...(action === "Ask"
            ? { clarification: { questionId: "release", text } }
            : { answers: { release: text } }),
        }),
      ),
    );
    const response = dispatchedCommands().find(
      (command) => command.type === "runtime-request.respond",
    );
    expect(response).not.toHaveProperty(action === "Ask" ? "answers" : "clarification");
  },
);

it("sends the text of a question back as the answer with one click", async () => {
  const requestId = RuntimeRequestId.make("request:composer-decision");
  const text = "Release it on Monday";
  const waiting = withOpenQuestion(threadWithHistory("decision-taken-back", 1), requestId);
  const thread = {
    ...waiting,
    runtimeRequests: waiting.runtimeRequests.map((request) => ({
      ...request,
      clarification: { questionId: "release", text },
    })),
  };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await userEvent.click(page.getByRole("button", { name: "Send as answer" }));
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().filter(({ type }) => type === "runtime-request.respond"),
    ).toMatchObject([{ requestId, answers: { release: text } }]),
  );
});

it("Enter on an empty prompt resumes an interrupted thread", async () => {
  const history = threadWithHistory("interrupted", 1);
  const interruptedRun = { ...history.runs[0]!, status: "interrupted" as const };
  const thread = { ...history, runs: [interruptedRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByRole("button", { name: "Resume chat" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ manualContinuationOfRunId: interruptedRun.id }),
    ),
  );
});

it("an interrupted chat with an open question shows what came before it and waits for the answer", async () => {
  await using _viewport = await narrowViewport();
  const history = threadWithHistory("interrupted-question", 1);
  const requestId = RuntimeRequestId.make("request:interrupted-question");
  const reply = history.items.find((item) => item.type === "assistant_message")!;
  const thread = withOpenQuestion(
    {
      ...history,
      runs: [{ ...history.runs[0]!, status: "interrupted" as const }],
      messages: [
        {
          id: reply.messageId,
          threadId: history.id,
          runId: reply.runId,
          nodeId: null,
          role: "assistant",
          createdBy: "agent",
          creationSource: "provider",
          text: reply.text,
          attachments: [],
          streaming: false,
          createdAt: reply.updatedAt,
          updatedAt: reply.updatedAt,
        },
      ],
    },
    requestId,
    [
      {
        messageId: reply.messageId,
        end: "Answer 0 for interrupted-question.".length,
        digest: textDigest("Answer 0 for interrupted-question."),
      },
    ],
  );
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await userEvent.click(page.getByRole("button", { name: /^Context/ }));
  const context = page.getByRole("region", { name: "Context" });
  await expect.element(context.getByText("Answer 0 for interrupted-question.")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Resume chat" })).not.toBeInTheDocument();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await insertText("Release tomorrow");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "runtime-request.respond",
        requestId,
        answers: { release: "Release tomorrow" },
      }),
    ),
  );
  expect(dispatchedCommands()).not.toContainEqual(
    expect.objectContaining({ manualContinuationOfRunId: expect.anything() }),
  );
});

it("opens a file the message before a question names when only its text is loaded", async () => {
  await using _viewport = await narrowViewport();
  const history = threadWithHistory("reconnected-question", 12);
  const [prompt, reply, ...later] = history.items;
  if (reply?.type !== "assistant_message") throw new Error("Expected a reply");
  const text = "I changed [the plan](docs/plan.md).";
  const command: OrchestrationV2TurnItem = {
    ...reply,
    id: TurnItemId.make("moved-to-the-checkout"),
    type: "command_execution",
    input: "cd /work/checkout && ls docs",
  };
  const requestId = RuntimeRequestId.make("request:reconnected-question");
  const thread = {
    ...withOpenQuestion(
      {
        ...history,
        items: [prompt!, command, { ...reply, text }, ...later].map((item, ordinal) => ({
          ...item,
          ordinal,
        })),
        messages: [
          {
            id: reply.messageId,
            threadId: history.id,
            runId: reply.runId,
            nodeId: null,
            role: "assistant",
            createdBy: "agent",
            creationSource: "provider",
            text,
            attachments: [],
            streaming: false,
            createdAt: reply.updatedAt,
            updatedAt: reply.updatedAt,
          },
        ],
      },
      requestId,
      [{ messageId: reply.messageId, end: text.length, digest: textDigest(text) }],
    ),
    unloadedItems: 3,
  };
  using _environment = installFakeEnvironment([thread]);
  using _search = answerRpc(WS_METHODS.projectsSearchEntries, () =>
    Effect.succeed({ entries: [], truncated: false }),
  );
  using _metadata = answerRpc(
    WS_METHODS.filesystemGetMetadata,
    ({ paths }: { readonly paths: ReadonlyArray<string> }) =>
      Effect.succeed({
        entries: paths.map((path) =>
          path === "/work/checkout/docs/plan.md" ? { path, kind: "file", sizeBytes: 1 } : null,
        ),
      }),
  );
  using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await userEvent.click(page.getByRole("button", { name: /^Context/ }));
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  expect(readThreadTurnItems(ref).map(({ item }) => item.id)).not.toContain(reply.id);
  await userEvent.click(page.getByRole("link", { name: "the plan" }));
  await vi.waitFor(() =>
    expect(openFile.mock.lastCall?.slice(0, 2)).toEqual([ref, "/work/checkout/docs/plan.md"]),
  );
});

it("Escape in the empty composer shows Stop as Stopping, like a click", async () => {
  const history = threadWithHistory("stopping", 1);
  const runningRun = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [runningRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: expect.stringMatching(/^(thread\.stop|run\.interrupt)$/) }),
    ),
  );
  // The accepted interrupt's events never arrive, so the run stays active, as it does while
  // the provider is still stopping.
  await expect
    .element(page.getByRole("button", { name: "Stopping" }), { timeout: 2_000 })
    .toBeDisabled();
});

it("/side sends the draft's attachments and context, and keeps them when it does not start", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("side-attachments", 1);
  let holdFork = false;
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => holdFork && command.type === "thread.fork",
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  const image = page.getByRole("img", { name: "shot.png" });
  const sendImageToSideChat = async () => {
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(image).toBeVisible();
    await insertText("/side what is this?");
    await userEvent.keyboard("{Enter}");
    await expect.element(image).not.toBeInTheDocument();
  };
  // The tab opens once the start finished; until then `/side` refuses another side chat.
  const sideChatTabs = page.getByRole("button", { name: "Side chat", exact: true });
  const sentMessage = async (fields: Record<string, unknown>, openTabs: number) => {
    await vi.waitFor(() =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({ type: "message.dispatch", ...fields }),
      ),
    );
    await expect.element(sideChatTabs).toHaveLength(openTabs);
  };

  await sendImageToSideChat();
  await sentMessage(
    {
      text: "what is this?",
      attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
      context: {
        version: 1,
        records: [expect.objectContaining({ kind: "image", attachmentId: "upload-1" })],
      },
    },
    1,
  );

  // A reply alone is enough to send.
  await page.getByRole("button", { name: "Reply to this response" }).first().click();
  await userEvent.click(editor);
  await insertText("/side ");
  await userEvent.keyboard("{Enter}");
  await sentMessage(
    {
      context: expect.objectContaining({
        records: [expect.objectContaining({ kind: "response" })],
      }),
    },
    2,
  );

  // A failed start puts the message back after the draft typed meanwhile.
  holdFork = true;
  await sendImageToSideChat();
  await insertText("next draft");
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((command) => command.type === "thread.fork")).toHaveLength(
      3,
    ),
  );
  await rejectPendingCommand("Side chats are paused.");
  await expect.element(image).toBeVisible();
  await vi.waitFor(() =>
    expect((editor.element() as HTMLElement).innerText.split("\n").filter(Boolean)).toEqual([
      "next draft",
      "/side what is this?",
    ]),
  );
});

it("/side in a thread pop-out starts nothing and keeps the draft", async () => {
  const thread = threadWithHistory("side-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const prompt = "/side what is this?";
  useComposerDraftStore.getState().setPrompt(threadRef, prompt);

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const send = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(button?.disabled).toBe(false);
    return button!;
  });
  send.click();

  // The text once went to the thread as an ordinary message.
  await vi.waitFor(() =>
    expect(`${document.body.textContent}${popout.body.textContent}`).toContain(
      "Side chat not started",
    ),
  );
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  expect(readComposerDraftPrompt(threadRef)).toBe(prompt);
});

it("returns focus to the pop-out composer when one of its menus closes", async () => {
  const thread = threadWithHistory("menu-focus-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popoutWindow = threadPopoutWindow(threadRef)!;
  const popout = popoutWindow.document;
  const trigger = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[aria-label="GPT-5.4"]');
    expect(button).not.toBeNull();
    return button!;
  });
  // The main window keeps focus on its own field while the user works in the pop-out.
  const mainInput = document.body.appendChild(document.createElement("input"));
  using _mainInput = { [Symbol.dispose]: () => mainInput.remove() };
  mainInput.focus();

  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
  await act(async () => {
    popout.activeElement?.dispatchEvent(
      new PopoutKeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });

  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  await vi.waitFor(() =>
    expect(popout.activeElement?.getAttribute("contenteditable")).toBe("true"),
  );
});

it("copies the Markdown selected in a thread pop-out", async () => {
  const thread = threadWithHistory("copy-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const answer = `Answer 0 for ${thread.id}.`;
  await expect.element(page.getByText(answer)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const paragraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find((p) => p.textContent === answer);
    expect(match).toBeDefined();
    return match!;
  });
  const range = popout.createRange();
  range.selectNodeContents(paragraph);
  const selection = popout.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const clipboardData = new DataTransfer();
  paragraph.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));

  // The handler once read the main window's selection and left the copy to the browser.
  expect(clipboardData.getData("text/plain")).toBe(answer);
});

it("accepts a suggested prompt when clicking the Tab hint", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-desktop-suggestion", 1);
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId: thread.runs[0]!.id, text: "Run the checks" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  await page.viewport(1280, 800);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();
  await expect.element(editor).toHaveTextContent("Run the checks");
});

it("shows and accepts a suggested prompt on touch-only iPad and collapsed phone composers", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-touch-suggestion", 1);
  const runId = thread.runs[0]!.id;
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId, text: "Check the touch composer tests" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  const realMatchMedia = window.matchMedia.bind(window);
  using _touchOnly = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    if (query === "(any-pointer: fine)" || query === "(pointer: coarse)") {
      return {
        matches: query === "(pointer: coarse)",
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }
    return realMatchMedia(query);
  });
  await page.viewport(390, 844);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  // Collapsed phone composer surfaces the suggestion before expanding.
  await expect
    .element(page.getByRole("button", { name: "Expand composer" }))
    .toHaveTextContent("Check the touch composer tests");
  await page.getByRole("button", { name: "Expand composer" }).click();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await vi.waitFor(() => expect(editor.element().textContent).toBe(""));

  // At iPad width with no fine pointer, the expanded composer shows and accepts the suggestion.
  await page.viewport(820, 1180);
  await expect.element(page.getByText(/Check the touch composer tests/)).toBeVisible();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
});

it("pastes oversized local files as path chips in full access and keeps the limit error otherwise", async () => {
  const thread = threadWithHistory("oversized-local-paste", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  await insertText("extract this OLD please");
  await userEvent.keyboard(
    "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
  );

  const archive = new File(["x"], "Fight Night Round 3 (USA).7z", {
    type: "application/x-7z-compressed",
  });
  Object.defineProperty(archive, "size", { value: 51 * 1024 * 1024 });
  const dispatchFilePaste = (files: File[]) => {
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        types: ["Files", "text/plain"],
        files,
        items: files.map((file) => ({
          kind: "file",
          type: file.type,
          getAsFile: () => file,
          webkitGetAsEntry: () => ({ isDirectory: false }),
        })),
        getData: (format: string) =>
          format === "text/plain" ? files.map((file) => file.name).join("\n") : "",
      },
    });
    editor.element().dispatchEvent(event);
  };

  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }

  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "extract this [Fight Night Round 3 (USA).7z](/tmp/Fight%20Night%20Round%203%20%28USA%29.7z) please",
      }),
    ),
  );

  // Mixed ordinary-file + oversized local paste mid-prompt keeps both chips together at the caret.
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  await userEvent.click(editor);
  await insertText("check this please");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
  const note = new File(["hello"], "note.txt", { type: "text/plain" });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([note, archive]);
    });
  }
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(threadRef)).toMatch(
      /^check this \[note\.txt\]\(concordia-context:\/\/v1\/file\/[^)]+\) \[Fight Night Round 3 \(USA\)\.7z\]\(\/tmp\/Fight%20Night%20Round%203%20%28USA%29\.7z\) please$/,
    ),
  );
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
  });

  // On a WSL local backend, Windows paths convert before insertion.
  {
    const toLocalBackendPath = vi.fn(async (_backendId: string, windowsPath: string) =>
      windowsPath.replace(/^C:\\Users\\test\\/, "/mnt/c/Users/test/").replaceAll("\\", "/"),
    );
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [{ id: "primary", runningDistro: "Ubuntu" }],
      getPathForFile: (file: File) => `C:\\Users\\test\\${file.name}`,
      toLocalBackendPath,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
    expect(toLocalBackendPath).toHaveBeenCalledWith(
      "primary",
      "C:\\Users\\test\\Fight Night Round 3 (USA).7z",
    );
    await expect
      .element(
        page.getByRole("button", {
          name: "Preview /mnt/c/Users/test/Fight Night Round 3 (USA).7z",
        }),
      )
      .toBeVisible();
  }

  // Outside full access, the same local file still hits the attachment size limit error.
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
    useComposerDraftStore.getState().setRuntimeMode(threadRef, "approval-required");
  });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }
  await expect.element(page.getByText(/exceeds the .* attachment limit\./)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .not.toBeInTheDocument();
});

it("opening the right panel keeps the chat on screen", async () => {
  const thread = threadWithHistory("thread-panel", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  act(() => useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, thread.id), "diff"));

  // The chat once rendered forever here, and the app's error screen replaced both.
  await vi.waitFor(() =>
    expect(document.querySelector("[data-active-tab='true']")).toHaveTextContent("Diff"),
  );
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
});

it("leaves a deleted thread's link when the environment has no other threads", async () => {
  const deleted = { ...threadWithHistory("thread-deleted", 1), deleted: true as const };
  using _environment = installFakeEnvironment([deleted]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const deletedPath = `/${ENVIRONMENT_ID}/${deleted.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [deletedPath] }));
  await router.load();
  const leftDeletedThread = new Promise<string>((resolve) => {
    const unsubscribe = router.history.subscribe(() => {
      if (router.history.location.pathname === deletedPath) return;
      unsubscribe();
      resolve(router.history.location.pathname);
    });
  });
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  expect(await leftDeletedThread).toBe("/");
});

it("a delegated thread names its source by the environment's current name in both places", async () => {
  // The source was renamed after it delegated, and this client is connected to it.
  const delegated = {
    ...threadWithHistory("thread-delegated", 1),
    linkOrigin: {
      sessionId: "session-source",
      label: "Concordia · old-name",
      access: "full-access",
    },
    delegatedFrom: {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make("parent"),
      title: "Parent",
    },
  } as const;
  using _environment = installFakeEnvironment([delegated]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${delegated.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  await expect.element(page.getByText("Subagent of")).toBeVisible();
  await expect
    .element(page.getByText(/^Started from /), { timeout: 5_000 })
    .toHaveTextContent("Started from Render scenarios");
});

it("a sent message keeps its prompt in the saved draft until its file finishes uploading", async () => {
  const thread = threadWithHistory("thread-56383", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // The upload never finishes, as on a slow link when the page reloads.
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(() => {});
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  const input = document.querySelector<HTMLInputElement>(
    'form[data-chat-composer-form] input[type="file"]',
  );
  const files = new DataTransfer();
  files.items.add(new File(["step 1 took 9s\n"], "build.log", { type: "text/plain" }));
  input!.files = files.files;
  input!.dispatchEvent(new Event("change", { bubbles: true }));
  await expect.element(page.getByText("build.log").first()).toBeVisible();

  await userEvent.click(editor);
  await insertText("Summarise the slowest steps");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Sending…").first()).toBeVisible();

  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  // The composer is empty again; a reload must still bring back the unsent prompt.
  expect(readComposerDraftPrompt(threadRef)).toBe("");
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  expect(readComposerDraftPrompt(threadRef)).toContain("Summarise the slowest steps");
});

// regression: #57058 clicking the open thread's sidebar row again left focus on the row
it("clicking the open thread's sidebar row again keeps the composer ready to type", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("refocus-alpha", 1);
  const beta = threadWithHistory("refocus-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${alpha.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  await expect.element(betaRow).toBeVisible();

  await userEvent.click(betaRow);
  await vi.waitFor(() => expect(router.state.location.pathname).toContain(beta.id));
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
});

it("F2 right after clicking the open thread's sidebar row still starts its rename", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("rename-alpha", 1);
  const beta = threadWithHistory("rename-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${beta.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
  const focusedKeys: string[] = [];
  const recordKey = (event: Event) => {
    if (event instanceof KeyboardEvent) focusedKeys.push(event.key);
  };
  editor.element().addEventListener("keydown", recordKey);
  await userEvent.keyboard("{F2}");
  editor.element().removeEventListener("keydown", recordKey);
  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${betaKey}"] input`)).toHaveFocus(),
  );
  // The focused surface (a terminal, when one has focus) must not also receive the F2.
  expect(focusedKeys).toEqual([]);
});

const USAGE_NOW = Date.parse("2026-12-22T12:00:00.000Z");
const ago = (minutes: number) => new Date(USAGE_NOW - minutes * 60_000).toISOString();

const usageReading = (
  usedPercent: number,
  checked = 1,
  resetsIn = 90,
): ServerProviderUsageLimits => ({
  checkedAt: ago(checked),
  windows: [
    {
      id: "primary",
      kind: "session",
      label: "Session",
      usedPercent,
      windowDurationMins: 300,
      resetsAt: ago(-resetsIn),
    },
  ],
});

const usageAccount = (
  instanceId: string,
  usageLimits: ServerProviderUsageLimits | undefined,
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make("codex"),
  displayName: "Work",
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated", email: `${instanceId}@private.test` },
  checkedAt: ago(1),
  models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
  ...(usageLimits ? { usageLimits } : {}),
});

const usageChat = (instanceId: string) =>
  threadWithHistory(`usage-${instanceId}`, 1, {
    instanceId: ProviderInstanceId.make(instanceId),
    model: "gpt-5.4",
  });

/** Every account state behind the usage meter, opened on the chat of `instanceId`. */
async function openUsageApp(instanceId: string) {
  await using scope = new AsyncDisposableStack();
  vi.setSystemTime(USAGE_NOW);
  scope.defer(() => void vi.useRealTimers());
  const accounts = [
    usageAccount("codex", usageReading(62)),
    usageAccount("codex_side", usageReading(94)),
    usageAccount("codex_new", undefined),
    usageAccount("codex_reset", usageReading(97, 10, -3)),
    usageAccount("codex_old", usageReading(33, 40)),
    usageAccount("codex_unrenewed", { ...usageReading(92, 10), failedCheckAt: ago(1) }),
    usageAccount("codex_failed", {
      checkedAt: ago(1),
      windows: [],
      unavailable: { reason: "probeFailed" },
    }),
    usageAccount("codex_access", { checkedAt: ago(1), windows: [], needsUsageAccess: true }),
    { ...usageAccount("codex_off", usageReading(50)), enabled: false },
  ];
  scope.use(
    installFakeEnvironment(
      accounts.map(({ instanceId }) => usageChat(instanceId)),
      {
        providers: accounts,
        settings: {
          providerInstances: Object.fromEntries(
            accounts.map(({ instanceId, driver }) => [instanceId, { driver, enabled: true }]),
          ),
        },
      },
    ),
  );
  const checks: unknown[] = [];
  let finishCheck = Deferred.makeUnsafe<void>();
  // Like a server whose checks bring nothing new: it answers and keeps every reading.
  scope.use(
    answerRpc(
      WS_METHODS.serverRefreshProviders,
      (input: typeof WsServerRefreshProvidersRpc.payloadSchema.Type) => {
        if (!input.limitsOnly) return Effect.succeed({ providers: [] });
        checks.push({ fresh: input.fresh, instanceId: input.instanceId });
        return Deferred.await(finishCheck).pipe(Effect.as({ providers: [] }));
      },
    ),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const path = (id: string) => `/${ENVIRONMENT_ID}/${usageChat(id).id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path(instanceId)] }));
  await router.load();
  scope.use(
    await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    }),
  );
  const mounted = scope.move();
  return {
    router,
    path,
    checks,
    meter: (summary: string) =>
      page.getByRole("button", { name: `Usage limits. ${summary}`, exact: true }),
    popup: page.getByRole("dialog", { name: "Usage limits" }),
    holdChecks: () => {
      finishCheck = Deferred.makeUnsafe<void>();
    },
    finishChecks: () => Deferred.doneUnsafe(finishCheck, Effect.void),
    [Symbol.asyncDispose]: () => mounted.disposeAsync(),
  };
}

it("the usage meter follows the chat's account by instance, with e-mails hidden", async () => {
  await using app = await openUsageApp("codex_reset");
  const { router, path, checks, meter, popup } = app;

  // The words follow the check: once it ended without a reading, nothing is being checked.
  await meter("Reset, checking").click();
  await expect.element(popup.getByText("Reset, checking")).toBeVisible();
  // Nobody clicked, so the server may still decide that a reading is recent enough.
  expect(checks).toContainEqual({ fresh: false, instanceId: "codex_reset" });
  expect(checks).not.toContainEqual(expect.objectContaining({ fresh: true }));
  app.finishChecks();
  await expect.element(meter("Reset, not checked yet")).toBeInTheDocument();
  await expect.element(popup.getByText("Reset, not checked yet")).toBeVisible();
  await expect.element(popup.getByRole("button", { name: "Check again" })).toBeVisible();
  await expect.element(popup.getByText(/\d%/)).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");

  await router.navigate({ href: path("codex") });
  await expect.element(meter("5-hour: 62% used")).toBeVisible();
  await router.navigate({ href: path("codex_side") });
  await meter("5-hour: 94% used").click();
  await expect.element(popup.getByText("94% used")).toBeVisible();
  await expect.element(popup.getByText("62% used")).not.toBeInTheDocument();
  // Before the list grows, which moves this row from under the pointer.
  await userEvent.hover(popup.getByText("94% used"));
  await expect.element(page.getByText("Even use would be at 70% now")).toBeVisible();
  await popup.getByRole("button", { name: "Show all usage limits" }).click();
  await expect.element(popup.getByText("62% used")).toBeVisible();
  await expect.element(popup.getByText("#2", { exact: true })).toBeVisible();
  // Finished accounts show while another is still on its first check.
  await expect.element(popup.getByText("Checking…", { exact: true })).toBeVisible();
  expect(document.body.innerHTML).not.toContain("private.test");
  await userEvent.keyboard("{Escape}");
  await expect.element(popup).not.toBeInTheDocument();
});

it("the usage meter explains an account without a reading", async () => {
  await using app = await openUsageApp("codex_new");
  const { router, path, meter, popup } = app;
  app.finishChecks();

  for (const [instanceId, summary, text] of [
    ["codex_new", "Checking", "Checking…"],
    ["codex_failed", "Couldn't check", "Couldn't check"],
    ["codex_access", "Allow usage access", "Allow usage access"],
    [
      "codex_off",
      "Account not available",
      "This chat's account is not available. It was removed, turned off or cannot run here.",
    ],
  ] as const) {
    await router.navigate({ href: path(instanceId) });
    await meter(summary).click();
    await expect.element(popup.getByText(text, { exact: true })).toBeVisible();
    await expect.element(popup.getByText(/\d%/)).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(popup).not.toBeInTheDocument();
  }
});

it("the usage meter marks a reading that is old or could not be renewed", async () => {
  await using app = await openUsageApp("codex_unrenewed");
  const { router, path, checks, meter, popup } = app;
  app.finishChecks();

  // An automatic check that failed makes a recent reading look old too.
  await router.navigate({ href: path("codex_unrenewed") });
  const unrenewed = meter("5-hour: 92% used. Couldn't check. Checked 10 min ago");
  await expect.element(unrenewed.getByText("92%")).toHaveClass("text-muted-foreground");
  await router.navigate({ href: path("codex_old") });
  await meter("5-hour: 33% used. Checked 40 min ago").click();
  await popup.getByRole("button", { name: "Check again" }).click();
  await vi.waitFor(() => expect(checks).toContainEqual({ fresh: true, instanceId: "codex_old" }));
  await expect
    .element(meter("5-hour: 33% used. Couldn't check. Checked 40 min ago"))
    .toBeInTheDocument();
  await expect.element(popup.getByRole("button", { name: "Check again" })).toBeVisible();
  await userEvent.keyboard("{Escape}");

  // A minute-old reading looks fine until a check fails to renew it.
  await router.navigate({ href: path("codex_side") });
  app.holdChecks();
  await meter("5-hour: 94% used").click();
  await popup.getByRole("button", { name: "Refresh limits" }).click();
  await expect.element(popup.getByText("Checking…", { exact: true })).toBeVisible();
  app.finishChecks();
  await expect.element(popup.getByText("Couldn't check · Checked 1 min ago")).toBeVisible();
  const failedMeter = meter("5-hour: 94% used. Couldn't check. Checked 1 min ago");
  await expect.element(failedMeter.getByText("Couldn't check")).toBeVisible();
  await expect.element(failedMeter.getByText("94%")).not.toHaveClass("text-error-foreground");
});

it("a revealed e-mail hides again when its row shows another account or login", async () => {
  const row = (instanceId: string, email: string, workspaceId?: string) => {
    const provider = usageAccount(instanceId, usageReading(62));
    const account = resolveChatUsageAccount({
      environmentId: ENVIRONMENT_ID,
      instanceId: provider.instanceId,
      driver: provider.driver,
      providers: [{ ...provider, auth: { ...provider.auth, email, workspaceId } }],
      sources: [],
    });
    return <UsageAccountRow account={account!} now={USAGE_NOW} onAllowAccess={() => {}} />;
  };
  await using screen = await render(row("codex", "a@private.test"));
  const reveal = (email: string) =>
    screen
      .getByRole("button", { name: "Toggle account email visibility" })
      .click()
      .then(() => expect.element(screen.getByText(email)).toBeVisible());

  await reveal("a@private.test");
  await screen.rerender(row("codex", "b@private.test"));
  await expect.element(screen.getByText("private.test")).not.toBeInTheDocument();
  await screen.rerender(row("codex", "a@private.test"));
  await expect.element(screen.getByText("private.test")).not.toBeInTheDocument();
  await reveal("a@private.test");
  await screen.rerender(row("codex", "a@private.test", "other-workspace"));
  await expect.element(screen.getByText("private.test")).not.toBeInTheDocument();
  await reveal("a@private.test");
  await screen.rerender(row("codex_side", "a@private.test", "other-workspace"));
  await expect.element(screen.getByText("private.test")).not.toBeInTheDocument();
});

it("the usage pop-up opens in the window that shows the chat", async () => {
  vi.setSystemTime(USAGE_NOW);
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  const thread = usageChat("codex");
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  expect(openUsagePopup(threadRef)).toBe(false);

  using _environment = installFakeEnvironment([thread], {
    providers: [usageAccount("codex", usageReading(62))],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const child = threadPopoutWindow(threadRef)!;
  await vi.waitFor(() => expect(child.document.querySelector("[data-usage-meter]")).not.toBeNull());

  expect(openUsagePopup(threadRef)).toBe(true);
  await vi.waitFor(() => expect(child.document.body.textContent).toContain("62% used"));
  expect(document.querySelector('[data-slot="popover-popup"]')).toBeNull();
});

const CLAUDE: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-4-6",
};
const COMMAND_PROVIDER = {
  ...CLAUDE_PROVIDER,
  slashCommands: ["cost", "context", "status", "model"].map((name) => ({ name })),
};

/** Where the context of a question stays closed until it is opened. */
async function narrowViewport() {
  const { innerWidth: width, innerHeight: height } = window;
  await page.viewport(414, 896);
  return { [Symbol.asyncDispose]: () => page.viewport(width, height) };
}

async function openChat(
  thread: FakeThread,
  {
    otherThreads = [],
    ...options
  }: Parameters<typeof installFakeEnvironment>[1] & {
    readonly otherThreads?: ReadonlyArray<FakeThread>;
  } = {},
) {
  await using stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([thread, ...otherThreads], {
      acceptCommands: true,
      providers: [COMMAND_PROVIDER],
      ...options,
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  // The app starts this before it renders; closing Settings returns to the place it recorded.
  stack.defer(startMainAppLocationTracking(router));
  // AppRoot brings its own router.
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const owned = stack.move();
  return {
    router,
    threadRef: scopeThreadRef(ENVIRONMENT_ID, thread.id),
    editor: page.getByTestId("composer-editor"),
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

const sentMessages = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" ? [command.text] : [],
  );
const draftOf = (threadRef: ScopedThreadRef) => readComposerDraftPrompt(threadRef) ?? "";
/** Without the app's styles a dialog lies under its own backdrop, where a pointer cannot reach. */
async function press(name: string | RegExp) {
  const button = page.getByRole("dialog").getByRole("button", { name });
  await expect.element(button).toBeVisible();
  await act(async () => (button.element() as HTMLButtonElement).click());
}
const popupOf = (doc: Document) => doc.querySelector<HTMLElement>("[data-command-popup]");

it.each([
  { surfaces: ["dialog"] },
  { surfaces: ["control", "usage", "chatSearch"] },
  { surfaces: ["settings"] },
])("opens bare commands ($surfaces), posts nothing and returns to the composer", async (group) => {
  await using chat = await openChat(threadWithHistory("popups", 1, CLAUDE));
  const { pathname } = chat.router.state.location;
  await userEvent.click(chat.editor);
  for (const command of POPUP_COMMAND_NAMES) {
    const { surface } = POPUP_COMMANDS[command];
    if (!group.surfaces.includes(surface.kind)) continue;
    const opened = () => {
      switch (surface.kind) {
        case "settings":
          return (
            chat.router.state.location.pathname === surface.to &&
            document.activeElement?.closest("[data-app-modal]") != null
          );
        case "chatSearch":
          return document.querySelector("[data-command-palette]") !== null;
        case "usage":
          return document.querySelector("[data-usage-meter][aria-expanded='true']") !== null;
        case "control":
          return document.querySelector("[data-composer-shortcut][aria-expanded='true']") !== null;
        default:
          return popupOf(document)?.dataset.commandPopup === command;
      }
    };
    // The test server sends the Settings page uncompiled, which can take over a second.
    if (surface.kind === "settings") await chat.router.preloadRoute({ to: surface.to });
    await userEvent.keyboard(`/${command}{Enter}`);
    await vi.waitFor(() => expect(opened(), `/${command} opens`).toBe(true));
    // Permissions are a menu inside the model picker, and Escape closes one layer at a time.
    if (surface.kind === "control" && surface.control === "composer.mode") {
      await vi.waitFor(() =>
        expect(document.activeElement?.closest("[data-composer-permissions]")).not.toBeNull(),
      );
      await userEvent.keyboard("{Escape}");
    }
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(opened(), `/${command} closes`).toBe(false);
      expect(chat.router.state.location.pathname).toBe(pathname);
    });
    // Settings hands focus back through the app's own focus areas, which a test does not start.
    if (surface.kind === "settings") await userEvent.click(chat.editor);
    else await expect.element(chat.editor).toHaveFocus();
    expect(draftOf(chat.threadRef)).toBe("");
  }
  expect(sentMessages()).toEqual([]);
});

it("keeps the rest of the draft, and sends a command with text to the agent", async () => {
  await using chat = await openChat(threadWithHistory("popup-draft", 1, CLAUDE));
  await userEvent.click(chat.editor);
  await userEvent.keyboard("fix the tests{Home}/status{Enter}");
  await vi.waitFor(() => expect(popupOf(document)?.dataset.commandPopup).toBe("status"));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(popupOf(document)).toBeNull());
  expect(draftOf(chat.threadRef)).toBe("fix the tests");

  // A command the agent has can still go to it, and the draft stays.
  await userEvent.click(chat.editor);
  await userEvent.keyboard("{Home}/cost{Enter}");
  await press("Send to the agent");
  await vi.waitFor(() => expect(sentMessages()).toEqual(["/cost"]));
  expect(draftOf(chat.threadRef)).toBe("fix the tests");

  await act(async () => useComposerDraftStore.getState().setPrompt(chat.threadRef, ""));
  await userEvent.click(chat.editor);
  await userEvent.keyboard("/status today{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toEqual(["/cost", "/status today"]));
  expect(popupOf(document)).toBeNull();
});

/** A chat whose agent waits for an answer. */
function threadWithQuestion(
  history: FakeThread,
  allowCustomAnswer = true,
  evidence?: OrchestrationV2QuestionEvidence,
): FakeThread {
  const { id } = history;
  const requestId = RuntimeRequestId.make(`request:${id}`);
  const nodeId = NodeId.make(`node:${id}`);
  const at = DateTime.makeUnsafe("2026-04-20T00:00:00.000Z");
  return {
    ...history,
    runtimeRequests: [
      {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: at,
        resolvedAt: null,
      },
    ],
    items: [
      ...history.items,
      {
        id: TurnItemId.make(`item:${id}`),
        threadId: history.id,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: history.items.length + 1,
        status: "waiting",
        title: null,
        startedAt: at,
        completedAt: null,
        updatedAt: at,
        type: "user_input_request",
        requestId,
        responseMode: "message",
        questions: [
          {
            id: "release",
            header: "Release",
            question: "When should we release?",
            allowCustomAnswer,
            options: [
              { label: "Today", description: "Ship now" },
              { label: "Monday", description: "Ship after the weekend" },
            ],
            ...(evidence ? { evidence } : {}),
          },
        ],
      },
    ],
  };
}

it.each([
  "/context{Enter}",
  "/context{Escape}{Enter}",
  "/context{Escape}{Control>}{Enter}{/Control}",
  " /context{Escape}{Enter}",
])(
  "returns from a command to the open question with its option still chosen (%s)",
  async (keys) => {
    await using chat = await openChat(
      // Its own chat, because a choice that is kept from the last one would be taken back.
      threadWithQuestion(threadWithHistory(`popup-question-${keys.length}`, 1, CLAUDE)),
    );
    await expect.element(page.getByText("When should we release?")).toBeVisible();
    const chosen = page.getByRole("button", { name: /Monday/, pressed: true });
    await userEvent.click(page.getByRole("button", { name: /Monday/ }));
    await expect.element(chosen).toBeVisible();

    await userEvent.click(chat.editor);
    await userEvent.keyboard(keys);
    await vi.waitFor(() => expect(popupOf(document)?.dataset.commandPopup).toBe("context"));
    // A new message would close the question.
    await expect.element(page.getByRole("button", { name: "Send to the agent" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(popupOf(document)).toBeNull());

    await expect.element(page.getByText("When should we release?")).toBeVisible();
    await expect.element(chosen).toBeVisible();
    expect(dispatchedCommands().map(({ type }) => type)).not.toContain("runtime-request.respond");
    expect(sentMessages()).toEqual([]);
  },
);

type RequestCapability = NonNullable<FakeThread["runtimeRequests"]>[number]["responseCapability"];

const LIVE: RequestCapability = {
  type: "live",
  providerSessionId: ProviderSessionId.make("session:question"),
  supportsClarification: true,
};

/** The same open request with other questions, and how its answer would reach the agent. */
function askingInstead(
  thread: FakeThread,
  questions: ReadonlyArray<OrchestrationV2UserInputQuestion>,
  responseCapability: RequestCapability = { type: "message" },
): FakeThread {
  return {
    ...thread,
    runtimeRequests: thread.runtimeRequests!.map((request) => ({ ...request, responseCapability })),
    items: thread.items.map((item) =>
      item.type === "user_input_request" ? { ...item, questions } : item,
    ),
  };
}

it("keeps a provider's linked question and its draft in the question card", async () => {
  const waiting = threadWithQuestion(threadWithHistory("linked-question", 1, CLAUDE));
  const questions = [
    {
      id: "host",
      header: "Host",
      question: "Which host? See https://example.com/pricing",
      options: [
        { label: "A", description: "Costs 40 dollars a month" },
        { label: "B", description: "Free, but no backups" },
      ],
    },
    {
      id: "database",
      header: "Database",
      question: "Which database?",
      options: [{ label: "SQLite", description: "One file" }],
    },
  ];
  await using _chat = await openChat(askingInstead(waiting, questions, LIVE));
  await expect.element(page.getByText("Free, but no backups")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Open review" })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: /Costs 40 dollars/ }));
  const chosen = page.getByRole("button", { name: /Costs 40 dollars/, pressed: true });
  await expect.element(chosen).toBeVisible();

  // Asking the agent first and a server restart both turn the live request into a message one.
  updateFakeThread(askingInstead(waiting, questions));
  // Only a request answered by message can be dismissed.
  await expect.element(page.getByRole("button", { name: /Dismiss/ })).toBeVisible();
  await expect.element(chosen).toBeVisible();
});

const COMMAND_TO_COPY = "npm login --scope=@acme";
/** A chat with a step, a check and a dismissed decision, none of which it waits for. */
function threadForLater(name: string): FakeThread {
  const asked = askingInstead(threadWithQuestion(threadWithHistory(name, 1, CLAUDE)), [
    {
      id: "step",
      header: "To do",
      question: "Sign in to the registry",
      options: [{ label: "Done", description: COMMAND_TO_COPY }],
      step: { kind: "do", command: COMMAND_TO_COPY },
    },
  ]);
  const [request] = asked.runtimeRequests!;
  const runId = asked.runs[0]!.id;
  const choice = (label: string) => ({ questionId: "step", options: [{ label }] });
  return {
    ...asked,
    runtimeRequests: [{ ...request!, status: "expired", later: true }],
    items: asked.items.map((item) =>
      item.type === "user_input_request"
        ? { ...item, status: "completed", completedAt: item.startedAt, later: "open" }
        : item,
    ),
    laterItems: [
      {
        requestId: request!.id,
        runId,
        kind: "do",
        prompt: "Sign in to the registry",
        command: COMMAND_TO_COPY,
        choice: choice("Done"),
        createdAt: "2026-03-17T19:00:00.000Z",
      },
      {
        requestId: RuntimeRequestId.make("letter"),
        runId,
        kind: "check",
        prompt: "Read the letter",
        // The first letter of the host is Cyrillic.
        url: "https://\u0430pple.example/letter",
        command: "cat letter.md\u202E",
        choice: choice("Accept"),
        createdAt: "2026-03-17T19:01:00.000Z",
      },
      {
        requestId: RuntimeRequestId.make("name"),
        runId,
        kind: "decide",
        prompt: "Which name?",
        createdAt: "2026-03-17T19:02:00.000Z",
        dismissedAt: "2026-03-17T19:10:00.000Z",
      },
    ],
  };
}
const laterCommands = () =>
  dispatchedCommands().filter(
    ({ type }) => type === "runtime-request.respond" || type === "thread.later-item.restore",
  );

it("lists and counts the to-dos, copies its command and takes Done", async () => {
  using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const thread = threadForLater("later-list");
  await using _chat = await openChat(thread);
  // The bell's name holds its number, and the message box takes ordinary messages.
  await userEvent.click(page.getByRole("button", { name: "Needs attention, 2 items wait" }));
  const group = page.getByRole("region", { name: /Your to-dos/ });
  await expect.element(group.getByText("Read the letter")).toBeVisible();

  // It names the host the browser opens, and copies no command with something nobody sees in it.
  const link = group.getByRole("link", { name: "xn--pple-43d.example/letter" });
  await expect.element(link).toHaveAttribute("href", "https://xn--pple-43d.example/letter");
  await expect.element(group.getByText("U+202E")).toBeVisible();

  await userEvent.click(group.getByRole("button", { name: "Copy command" }));
  await expect.element(group.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(COMMAND_TO_COPY);
  expect(laterCommands()).toEqual([]);

  await userEvent.click(group.getByRole("button", { name: "Done", exact: true }));
  await userEvent.click(group.getByRole("button", { name: "Accept" }));
  await userEvent.click(group.getByRole("button", { name: "Dismissed" }));
  await userEvent.click(group.getByRole("button", { name: "Bring back" }));
  await vi.waitFor(() =>
    expect(laterCommands()).toMatchObject([
      { requestId: thread.runtimeRequests![0]!.id, answers: { step: "Done" } },
      { requestId: "letter", answers: { step: "Accept" } },
      { type: "thread.later-item.restore", requestId: "name" },
    ]),
  );
});

it("opens the card of a step for later only when asked, and a click on Done sends nothing yet", async () => {
  await using _chat = await openChat(threadForLater("later-card"));
  const card = page.getByRole("region", { name: "To do" });
  await expect.element(card).not.toBeInTheDocument();
  const line = page.getByText("2 to-dos for you in this chat");
  await expect.element(line).toBeVisible();
  // The row in the chat has the same button; the last one is at the message box.
  await userEvent.click(page.getByRole("button", { name: "Open", exact: true }).last());
  await expect.element(line).not.toBeInTheDocument();
  await expect.element(card.getByText(COMMAND_TO_COPY)).toBeVisible();
  await userEvent.click(card.getByRole("button", { name: "Done" }));
  await expect.element(card.getByRole("button", { name: "Done", pressed: true })).toBeVisible();
  expect(laterCommands()).toEqual([]);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(laterCommands()).toMatchObject([
      { type: "runtime-request.respond", answers: { step: "Done" } },
    ]),
  );
});

const REVIEW_MARKDOWN = `data:text/markdown,${encodeURIComponent(
  "Notes from the agent\n\n![Tracking logo](http://127.0.0.1:9/logo.png)",
)}`;
// Wider than any test window, so it fills the stage, whose styles do not load here.
const REVIEW_PICTURE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4000' height='300'/%3E";

async function openReviewChat(
  id: string,
  pieces: ReadonlyArray<ReviewPiece>,
  options?: Parameters<typeof openChat>[1],
) {
  const thread = askingInstead(
    threadWithQuestion(threadWithHistory(id, 1, CLAUDE)),
    ["constructor", "second"].map((item) => ({
      id: item,
      header: `The ${item}`,
      question: "Is it clear?",
      options: [
        { label: "Good", description: "Good" },
        { label: "Change it", description: "Change it" },
      ],
      review: { pieces },
    })),
  );
  const requestId = thread.runtimeRequests![0]!.id;
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  await using stack = new AsyncDisposableStack();
  stack.use(
    answerRpc(WS_METHODS.assetsCreateUrl, () =>
      Effect.succeed({
        relativeUrl: pieces[0]?._tag === "file" ? REVIEW_MARKDOWN : REVIEW_PICTURE,
        expiresAt: Date.parse("2099-01-01T00:00:00Z"),
      }),
    ),
  );
  stack.use(await openChat(thread, options));
  await userEvent.click(page.getByRole("button", { name: "Open review" }));
  await expect.element(page.getByRole("heading", { name: "The constructor" })).toBeVisible();
  const owned = stack.move();
  return {
    draftKey: reviewDraftKey(threadRef, requestId),
    threadRef,
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

it("keeps a review's verdict and pins until the server has closed it", async () => {
  await using review = await openReviewChat("review-close", [{ _tag: "text", text: "Hello" }], {
    holdCommand: ({ type }) => type === "thread.user-input.dismiss",
  });
  await press(/Change it/);
  updateReviewItemDraft(
    review.draftKey,
    { id: "constructor", header: "The constructor" },
    (item) => ({ ...item, pins: [{ id: "pin", piece: 0, x: 0.5, y: 0.5, comment: "Too dark" }] }),
  );
  const draft = entryById(readReviewDraft(review.draftKey).items, "constructor");
  await press("Check and send");
  await press("Close without answering the rest");
  await act(async () =>
    (page.getByRole("button", { name: "Close review" }).element() as HTMLButtonElement).click(),
  );
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "thread.user-input.dismiss" }),
    ),
  );
  await rejectPendingCommand("The connection was lost.");
  await expect.element(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  expect(entryById(readReviewDraft(review.draftKey).items, "constructor")).toEqual(draft);
  expect(draftOf(review.threadRef)).toBe("");
});

it("pins from the keyboard and moves a zoomed picture", async () => {
  await using review = await openReviewChat("review-pins", [
    { _tag: "picture", picture: { path: "/repo/card.png" } },
  ]);
  const pins = () => entryById(readReviewDraft(review.draftKey).items, "constructor")?.pins ?? [];
  const stage = page.getByRole("region", { name: "The constructor" });
  await expect.element(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
  const key = async (name: string) => {
    (stage.element() as HTMLElement).focus();
    await userEvent.keyboard(name);
  };
  await key("{Enter}");
  await vi.waitFor(() => expect(pins()).toHaveLength(1));
  expect(pins()[0]?.x).toBeCloseTo(0.5, 1);
  expect(pins()[0]?.y).toBeCloseTo(0.5, 1);
  await key("+");
  await key("{ArrowRight}");
  await expect.element(page.getByRole("heading", { name: "The constructor" })).toBeVisible();
});

it("stops at the number of pins an answer can hold", async () => {
  await using review = await openReviewChat("review-pin-limit", [
    { _tag: "picture", picture: { path: "/repo/card.png" } },
  ]);
  const pins = () => entryById(readReviewDraft(review.draftKey).items, "constructor")?.pins?.length;
  const item = { id: "constructor", header: "The constructor" };
  updateReviewItemDraft(review.draftKey, item, (draft) => ({
    ...draft,
    pins: Array.from({ length: 49 }, (_, index) => ({
      id: `pin-${index}`,
      piece: 0,
      x: 0,
      y: 0,
      comment: "",
    })),
  }));
  const stage = page.getByRole("region", { name: "The constructor" });
  const pressPicture = () =>
    act(async () => {
      const bounds = stage.element().getBoundingClientRect();
      const at = {
        bubbles: true,
        clientX: bounds.left + bounds.width / 2,
        clientY: bounds.top + bounds.height / 2,
      };
      stage.element().dispatchEvent(new PointerEvent("pointerdown", at));
      stage.element().dispatchEvent(new MouseEvent("click", at));
    });
  await expect.element(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await pressPicture();
  await vi.waitFor(() => expect(pins()).toBe(50));
  await pressPicture();
  expect(pins()).toBe(50);
  await expect.element(page.getByText(/holds up to 50 pinned comments/)).toBeInTheDocument();
});

it("shows a review's Markdown file without loading pictures from other servers", async () => {
  await using _review = await openReviewChat("review-markdown", [
    { _tag: "file", path: "/repo/notes.md" },
  ]);
  await expect.element(page.getByText("Notes from the agent")).toBeVisible();
  expect(document.querySelector('img[src^="http://127.0.0.1:9/"]')).toBeNull();
  await expect.element(page.getByText("Tracking logo")).toBeVisible();
});

it("frames a review's web page without the app's cookies", async () => {
  await using _review = await openReviewChat("review-page", [
    { _tag: "web", url: "https://example.invalid/" },
  ]);
  const frame = page.getByTitle("The constructor");
  await expect.element(frame).toHaveAttribute("sandbox", "allow-scripts allow-forms");
  // Cookies ignore ports, so a page on the app's host would get the session cookie.
  await expect.element(frame).toHaveAttribute("credentialless");
});

it("@ adds a picture shown beside the chat, named after what it shows", async () => {
  using _picture = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({
      relativeUrl: REVIEW_PICTURE,
      expiresAt: Date.parse("2099-01-01T00:00:00Z"),
    }),
  );
  // Wide enough for the panel to lie beside the chat instead of over it.
  await page.viewport(1600, 1000);
  await using chat = await openChat(threadWithHistory("mention-shown", 1, CLAUDE));
  const picture = (id: string, caption: string) => ({
    id,
    kind: "image" as const,
    attachmentId: `shown-${id}`,
    name: `${id}.svg`,
    mimeType: "image/svg+xml",
    caption,
  });
  useRightPanelStore.getState().presentBeside(chat.threadRef, {
    id: "tools",
    title: "Tools page",
    items: [picture("one", "Before"), picture("two", "After")],
  });
  await userEvent.click(page.getByTestId("composer-editor"));
  await insertText("In @aft");
  await expect.element(page.getByRole("option", { name: /After/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /Before/ })).not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    const draft = useComposerDraftStore.getState().getComposerDraft(chat.threadRef);
    expect(draft?.images.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: expect.any(String), name: "Tools page - After.svg" },
    ]);
    expect(draft?.prompt).toContain("In ![Tools page - After.svg](");
    expect(draft?.prompt).toContain(draft!.images[0]!.id);
  });
});

it("arrow keys walk through a group one picture at a time after a click on one", async () => {
  using _picture = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({
      relativeUrl: REVIEW_PICTURE,
      expiresAt: Date.parse("2099-01-01T00:00:00Z"),
    }),
  );
  await page.viewport(1600, 1000);
  await using chat = await openChat(threadWithHistory("shown-arrows", 1, CLAUDE));
  const picture = (id: string) => ({
    id,
    kind: "image" as const,
    attachmentId: `arrows-${id}`,
    name: `${id}.svg`,
    mimeType: "image/svg+xml",
    caption: id,
    group: "story",
  });
  useRightPanelStore.getState().presentBeside(chat.threadRef, {
    id: "story",
    title: "Story",
    items: [picture("First"), picture("Second"), picture("Third")],
  });
  await userEvent.click(page.getByRole("button", { name: "First", exact: true }));
  await expect.element(page.getByText("1 of 3")).toBeVisible();
  for (const [key, name, position] of [
    ["ArrowRight", "Second", "2 of 3"],
    ["ArrowRight", "Third", "3 of 3"],
    ["ArrowLeft", "Second", "2 of 3"],
  ] as const) {
    await userEvent.keyboard(`{${key}}`);
    await expect.element(page.getByText(position)).toBeVisible();
    // Alone, not back among the group's buttons.
    await expect.element(page.getByRole("tabpanel", { name })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "First", exact: true }))
      .not.toBeInTheDocument();
  }
});

it("opens a command typed into the Ask field of a choice-only question", async () => {
  await using chat = await openChat(
    threadWithQuestion(threadWithHistory("popup-ask", 1, CLAUDE), false),
  );
  const ask = page.getByRole("textbox", { name: "Ask before deciding" });
  await userEvent.click(ask);
  await userEvent.keyboard("/context{Enter}");
  await vi.waitFor(() => expect(popupOf(document)?.dataset.commandPopup).toBe("context"));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(popupOf(document)).toBeNull());
  await expect.element(ask).toHaveValue("");
  await expect.element(page.getByText("When should we release?")).toBeVisible();
  expect(dispatchedCommands().map(({ type }) => type)).not.toContain("runtime-request.respond");
  expect(draftOf(chat.threadRef)).toBe("");
});

it("runs a card's command by its ids and gives the agent its output only on request", async () => {
  await using _viewport = await narrowViewport();
  const command = "rg -n limit src";
  await using chat = await openChat(
    threadWithQuestion(threadWithHistory("card-run", 1, CLAUDE), true, {
      blocks: [
        { _tag: "command", command: "rm -rf dist", output: "" },
        { _tag: "command", command, output: "old" },
      ],
    }),
  );
  const requests: unknown[] = [];
  let result: DecisionCommandRunResult = {
    _tag: "ran",
    outcome: "done",
    output: "src/a.ts:1:limit",
    exitCode: 0,
  };
  using _run = answerRpc(WS_METHODS.decisionCommandRun, (input) => {
    requests.push(input);
    return Effect.succeed(result);
  });
  await userEvent.click(page.getByRole("button", { name: /^Context/ }));
  const run = page.getByRole("button", { name: "Run", exact: true });
  await expect.element(run.first()).toBeDisabled();
  await userEvent.click(run.last());
  await expect.element(page.getByText("src/a.ts:1:limit")).toBeVisible();
  expect(requests).toEqual([
    {
      threadId: chat.threadRef.threadId,
      requestId: "request:card-run",
      questionId: "release",
      blockIndex: 1,
      version: decisionCommandVersion(command),
      runId: expect.any(String),
    },
  ]);
  const answer = () => chat.editor.element().textContent;
  expect(answer()).toBe("");

  await userEvent.click(page.getByRole("button", { name: "Add to my answer" }));
  await vi.waitFor(() => expect(answer()).toContain("src/a.ts:1:limit"));
  expect(sentMessages()).toEqual([]);
  expect(dispatchedCommands().map(({ type }) => type)).not.toContain("runtime-request.respond");

  // The agent changed the stored command after the card was read.
  result = { _tag: "refused", reason: "changed" };
  await userEvent.click(page.getByRole("button", { name: "Run again" }));
  await expect.element(page.getByText(/The agent changed this command/)).toBeVisible();
  expect(page.getByRole("button", { name: "Add to my answer" }).query()).toBeNull();

  // Trying again does not help here, so only copying is left.
  result = { _tag: "refused", reason: "programUnsafe", detail: "rg" };
  await userEvent.click(run.last());
  await expect.element(page.getByText(/may be able to change rg/)).toBeVisible();
  await expect.element(run.last()).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Copy command" }).last()).toBeEnabled();
});

it("keeps the agent's own command in the menu and the window, but not over a question", async () => {
  const history = threadWithHistory("popup-agent", 1, CLAUDE);
  await using chat = await openChat(history);
  const ownStatus = page.getByRole("option", { name: /^\/status \(agent\)/ });
  await userEvent.click(chat.editor);
  await userEvent.keyboard("fix the tests{Home}/status");
  await userEvent.click(ownStatus);
  await vi.waitFor(() => expect(sentMessages()).toEqual(["/status"]));
  expect(draftOf(chat.threadRef)).toBe("fix the tests");
  expect(popupOf(document)).toBeNull();

  // The window has it too, although it has everything it wants to show. The question opens while
  // the window closes, and a new message would close that question.
  const style = document.createElement("style");
  style.textContent = "[data-command-popup] { transition: opacity 500ms !important; }";
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await userEvent.click(chat.editor);
  await userEvent.keyboard("{Home}/status{Enter}");
  const send = page.getByRole("button", { name: "Send to the agent" });
  await expect.element(send).toBeEnabled();
  const asking = threadWithQuestion(history);
  await act(async () => {
    (send.element() as HTMLButtonElement).click();
    updateFakeThread(asking);
  });
  await vi.waitFor(() => expect(popupOf(document)).toBeNull());
  await expect.element(page.getByText("When should we release?")).toBeVisible();
  await expect.element(page.getByText("/status was not sent")).toBeVisible();

  await userEvent.click(chat.editor);
  await userEvent.keyboard("/status");
  await expect
    .element(page.getByRole("option", { name: /status \(agent\).*Answer or dismiss/ }))
    .toBeVisible();
  await userEvent.click(ownStatus);
  await expect.element(page.getByText("When should we release?")).toBeVisible();
  expect(sentMessages()).toEqual(["/status"]);
});

it("keeps a command picked from the menu as the text of an edited queued message", async () => {
  const history = threadWithHistory("popup-queued", 1, CLAUDE);
  const messageId = MessageId.make("queued-message");
  const at = DateTime.makeUnsafe("2026-04-20T00:00:00.000Z");
  await using chat = await openChat({
    ...history,
    runs: [
      ...history.runs,
      {
        ...history.runs[0]!,
        id: RunId.make("queued-run"),
        ordinal: 2,
        status: "queued",
        userMessageId: messageId,
        startedAt: null,
        completedAt: null,
      },
    ],
    messages: [
      {
        id: messageId,
        threadId: history.id,
        runId: RunId.make("queued-run"),
        nodeId: null,
        role: "user",
        text: "later",
        attachments: [],
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: at,
        updatedAt: at,
      },
    ],
  });
  await userEvent.click(page.getByRole("button", { name: "Edit queued message" }));
  await expect.element(chat.editor).toHaveTextContent("later");
  await userEvent.click(chat.editor);
  await userEvent.keyboard("{Control>}a{/Control}/");
  // The rest are the agent's own. Every row here only completes the text.
  const rows = ["/side", "/btw", "/cost", "/context", "/status", "/model"];
  await expect.element(page.getByRole("option").first()).toBeVisible();
  expect(
    Array.from(
      document.querySelectorAll<HTMLElement>("[data-composer-item-id]"),
      ({ dataset }) => `/${dataset.composerItemId!.split(":").at(-1)}`,
    ).toSorted(),
  ).toEqual(rows.toSorted());
  for (const row of rows) {
    await userEvent.click(chat.editor);
    await userEvent.keyboard("{Control>}a{/Control}{Backspace}/");
    const option = await vi.waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        `[data-composer-item-id$=":${row.slice(1)}"]`,
      );
      expect(element, row).not.toBeNull();
      return element!;
    });
    await act(async () => option.click());
    await expect.element(chat.editor).toHaveTextContent(row);
    expect(popupOf(document)).toBeNull();
    expect(
      document.querySelector("[data-composer-shortcut][aria-expanded='true']"),
      `${row} opens no picker`,
    ).toBeNull();
  }
});

it("opens a command again while its window is still closing, and leaves /help out of its list", async () => {
  await page.viewport(1200, 900);
  await using chat = await openChat(threadWithHistory("popup-again", 1, CLAUDE));
  const style = document.createElement("style");
  style.textContent = `[data-command-popup] { transition: opacity 500ms !important; }
    [data-command-popup][data-ending-style] { opacity: 0 !important; }`;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const run = async (command: string) => {
    await act(async () => useComposerDraftStore.getState().setPrompt(chat.threadRef, command));
    const send = await vi.waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('button[type="submit"]');
      expect(button?.disabled).toBe(false);
      return button!;
    });
    await act(async () => send.click());
  };
  const isOpen = () => popupOf(document)?.hasAttribute("data-open") === true;
  await run("/help");
  await vi.waitFor(() => expect(isOpen()).toBe(true));
  expect(popupOf(document)!.querySelectorAll("li")).toHaveLength(POPUP_COMMAND_NAMES.length - 1);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(popupOf(document)?.hasAttribute("data-ending-style")).toBe(true));
  await run("/help");
  await vi.waitFor(() => expect(isOpen()).toBe(true));
  await press(/^\/status/);
  await vi.waitFor(() => expect(popupOf(document)?.dataset.commandPopup).toBe("status"));
  expect(isOpen()).toBe(true);
});

it("opens the usage pop-up from the header, or the limits in a side chat, and Escape closes only that", async () => {
  await page.viewport(1400, 900);
  const running = (id: string) => {
    const history = threadWithHistory(id, 1, CLAUDE);
    return { ...history, runs: [{ ...history.runs[0]!, status: "running", completedAt: null }] };
  };
  const side = running("popup-limits-side") as FakeThread;
  await using chat = await openChat(running("popup-limits") as FakeThread, {
    otherThreads: [side],
    providers: [
      {
        ...COMMAND_PROVIDER,
        usageLimits: {
          checkedAt: "2026-04-20T00:00:00.000Z",
          windows: [{ id: "five-hour", kind: "session", label: "5 hours", usedPercent: 42 }],
        },
      },
    ],
  });
  await userEvent.click(chat.editor);
  await userEvent.keyboard("/usage{Enter}");
  const popup = page.getByRole("dialog", { name: "Usage limits" });
  await expect.element(popup).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(popup).not.toBeInTheDocument();
  await expect.element(chat.editor).toHaveFocus();

  await act(async () => useRightPanelStore.getState().openThread(chat.threadRef, side.id));
  const sideEditor = page.getByRole("textbox", { name: `Message ${side.title}`, exact: true });
  await userEvent.click(sideEditor);
  await userEvent.keyboard("/usage{Enter}");
  const dismiss = page.getByRole("button", { name: "Dismiss usage limits" });
  await expect.element(dismiss).toBeVisible();
  await expect.element(popup).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(dismiss).not.toBeInTheDocument();
  await expect.element(sideEditor).toHaveFocus();
  // Escape stopped neither running turn, and no command was posted.
  expect(
    dispatchedCommands().filter(({ type }) => /interrupt|stop|message\.dispatch/.test(type)),
  ).toEqual([]);
});

it.each([
  { checked: true, message: null, says: /This is the newest one\./ },
  { checked: false, message: "The update server is down.", says: /The update server is down\./ },
])("looks for a new version when /update opens and reports it ($checked)", async (result) => {
  await using chat = await openChat(threadWithHistory("popup-check", 1, CLAUDE));
  const answer = Promise.withResolvers<void>();
  const checkForUpdate = vi.fn(async () => {
    await answer.promise;
    return { checked: result.checked, state: { ...APP_UP_TO_DATE, message: result.message } };
  });
  using _updater = stubDesktopUpdater(checkForUpdate);
  await userEvent.click(chat.editor);
  await userEvent.keyboard("/update{Enter}");
  await expect.element(page.getByText("Looking for a new version…")).toBeVisible();
  await act(async () => answer.resolve());
  await expect.element(page.getByText(result.says)).toBeVisible();
  expect(checkForUpdate).toHaveBeenCalledOnce();
});

it.each([
  { ends: APP_UP_TO_DATE, says: /This is the newest one\./ },
  {
    ends: { ...APP_UP_TO_DATE, status: "error", message: "The update server is down." },
    says: /The update server is down\./,
  },
] as const)(
  "follows a check the desktop app already runs to its result ($ends.status)",
  async (row) => {
    await using chat = await openChat(threadWithHistory("popup-checking", 1, CLAUDE));
    const checking = { ...APP_UP_TO_DATE, status: "checking" } as const;
    const checkForUpdate = vi.fn(async () => ({ checked: false, state: checking }));
    using updater = stubDesktopUpdater(checkForUpdate);
    await userEvent.click(chat.editor);
    await userEvent.keyboard("/update{Enter}");
    await vi.waitFor(() => expect(checkForUpdate).toHaveBeenCalledOnce());
    await act(async () => updater.publish(checking));
    await expect.element(page.getByText("Looking for a new version…")).toBeVisible();
    await act(async () => updater.publish(row.ends));
    await expect.element(page.getByText(row.says)).toBeVisible();
    expect(checkForUpdate).toHaveBeenCalledOnce();
  },
);

it("asks again when a newer update takes the place of the one being confirmed", async () => {
  await using chat = await openChat(threadWithHistory("popup-update", 1, CLAUDE));
  const installUpdate = vi.fn(() => new Promise<never>(() => {}));
  using updater = stubDesktopUpdater(
    async () => ({ checked: true, state: APP_UP_TO_DATE }),
    installUpdate,
  );
  await userEvent.click(chat.editor);
  await userEvent.keyboard("/update{Enter}");
  const ready = { ...APP_UP_TO_DATE, status: "downloaded", downloadedVersion: "9.0.0" } as const;
  await vi.waitFor(() => expect(popupOf(document)?.dataset.commandPopup).toBe("update"));
  await act(async () => updater.publish(ready));
  await press("Update…");
  await expect.element(page.getByRole("button", { name: "Update now" })).toBeVisible();
  await act(async () => updater.publish({ ...ready, downloadedVersion: "9.0.1" }));
  await expect.element(page.getByText("Version 9.0.1 is ready to install.")).toBeVisible();
  await press("Update…");
  await press("Update now");
  await vi.waitFor(() => expect(installUpdate).toHaveBeenCalledExactlyOnceWith("9.0.1"));
});

it.each(["/theme", "/resume"])(
  "gives the focus back to a popped-out chat when %s closes in the main window",
  async (command) => {
    await using chat = await openChat(threadWithHistory("popup-popout-return", 1, CLAUDE));
    await act(async () => useComposerDraftStore.getState().setPrompt(chat.threadRef, command));
    expect(await openThreadPopout(chat.threadRef, () => import("./threadPopoutChat"))).toBe(true);
    const popout = threadPopoutWindow(chat.threadRef)!.document;
    const revealThreadPopout = vi.fn(async () => true);
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getWindowZoomFactor: () => 1,
      revealWindow: async () => {},
      revealThreadPopout,
    });
    const editor = await vi.waitFor(() => {
      const element = popout.querySelector<HTMLElement>('[data-testid="composer-editor"]');
      expect(element).not.toBeNull();
      return element!;
    });
    const send = await vi.waitFor(() => {
      const button = popout.querySelector<HTMLButtonElement>('button[type="submit"]');
      expect(button?.disabled).toBe(false);
      return button!;
    });
    await act(async () => send.click());
    const surface = command === "/theme" ? "[data-app-modal]" : "[data-command-palette]";
    await vi.waitFor(() =>
      expect(document.querySelector(surface), `${command} opens`).not.toBeNull(),
    );
    await act(async () => editor.blur());
    expect(revealThreadPopout).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(revealThreadPopout).toHaveBeenCalledOnce());
    expect(popout.activeElement).toBe(editor);
    expect(document.querySelector(surface)).toBeNull();
  },
);

it("opens a command of a popped-out chat in that chat's window", async () => {
  await using chat = await openChat(threadWithHistory("popup-popout", 1, CLAUDE));
  await act(async () => useComposerDraftStore.getState().setPrompt(chat.threadRef, "/help"));
  expect(await openThreadPopout(chat.threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(chat.threadRef)!.document;
  const send = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(button?.disabled).toBe(false);
    return button!;
  });
  await act(async () => send.click());

  await vi.waitFor(() => expect(popupOf(popout)?.dataset.commandPopup).toBe("help"));
  expect(popupOf(document)).toBeNull();
  expect(draftOf(chat.threadRef)).toBe("");
  expect(sentMessages()).toEqual([]);
});
