import { EnvironmentRegistry, EnvironmentSupervisor } from "@concordia/client-runtime/connection";
import {
  AuthStandardClientScopes,
  type EnvironmentId as EnvironmentIdType,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSetupError,
  type ProviderAuthState,
  type ProviderInstanceConfig,
  type ServerProvider,
  WS_METHODS,
} from "@concordia/contracts";
import { DEFAULT_CLIENT_SETTINGS, DEFAULT_SERVER_SETTINGS } from "@concordia/contracts/settings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { connectionAtomRuntime } from "~/connection/runtime";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import { act, render } from "../../../test/render";
import { AccountOrder } from "./AccountSwitchSection";
import { AddAccountDialog } from "./AddAccountDialog";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";
import { RemoveAccountDialog } from "./FoundAccountDialogs";
import { foundAccountRows } from "./foundAccounts.logic";
import { useAddAccount } from "./useAddAccount";

const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex_0123456789ab");
const homePath = "/concordia/homes/codex-0123456789ab";

const failure = new ProviderSetupError({
  instanceId,
  operation: "test",
  detail: "Made-up failure",
});
const authState = (patch: Partial<ProviderAuthState>): ProviderAuthState => ({
  instanceId,
  phase: "waiting",
  flowId: "flow-1",
  authorizationUrl: null,
  expiresAt: null,
  message: null,
  ...patch,
});
const deviceCode = {
  type: "deviceCode",
  id: "deviceCode",
  url: "https://auth.openai.com/codex/device",
  userCode: "MADE-UP01",
} as const;
const provider = (id: ProviderInstanceId, auth: ServerProvider["auth"]): ServerProvider => ({
  instanceId: id,
  driver: codex,
  installed: true,
  enabled: true,
  version: "1.0.0",
  status: "ready",
  auth,
  checkedAt: "2026-12-22T12:00:00.000Z",
  models: [],
  skills: [],
  slashCommands: [],
  setup: { canAuthenticate: true, canInstall: false },
});

function AddAccount({ environmentId }: { readonly environmentId: EnvironmentIdType }) {
  const account = useAddAccount(environmentId, () => {});
  return (
    <>
      <button type="button" onClick={() => account.add(codex, { driver: codex })}>
        Start
      </button>
      <button type="button" onClick={() => account.resume(codex, instanceId)}>
        Resume
      </button>
      {account.setup ? (
        <AddAccountDialog
          environmentId={environmentId}
          environmentLabel="Remote device"
          setup={account.setup}
          onRetry={account.retry}
          onClearError={account.clearError}
          onClose={() => void account.close()}
        />
      ) : null}
    </>
  );
}

// The window's own close button has the same name as the footer's, and comes last.
const click = (name: string) => page.getByRole("button", { name, exact: true }).first().click();

/**
 * A device whose socket is the only fake layer: the app's own commands and subscriptions run
 * against these answers. Its id is the test's own, so no state is left for the next one.
 */
function openDevice(name: string, { broadcastMode = false } = {}) {
  const environmentId = EnvironmentId.make(name);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, broadcastMode });
  const auth = Atom.make(authState({ phase: "idle", flowId: null })).pipe(Atom.keepAlive);
  const answers = {
    createFolder: vi.fn(async (_input: unknown) => ({ homePath, instanceId })),
    start: vi.fn(async (_input: unknown) => authState({ phase: "starting" })),
    restart: vi.fn(async (_input: unknown) => authState({ phase: "starting" })),
    cancel: vi.fn(async (_input: unknown) => authState({ phase: "cancelled" })),
    logout: vi.fn(async (_input: unknown) => authState({ phase: "idle", flowId: null })),
    confirm: vi.fn(async (input: { readonly displayName: string }) => ({
      displayName: input.displayName,
    })),
    updateSettings: vi.fn(
      async (_input: { readonly providerInstanceMutation?: unknown }) => DEFAULT_SERVER_SETTINGS,
    ),
  };
  const answer =
    <I, A>(reply: (input: I) => Promise<A>) =>
    (input: I) =>
      Effect.tryPromise({ try: () => reply(input), catch: (error) => error as ProviderSetupError });
  const session = {
    client: {
      [WS_METHODS.providerAccountFolderCreate]: answer(answers.createFolder),
      [WS_METHODS.providerAuthStart]: answer(answers.start),
      [WS_METHODS.providerAuthRestart]: answer(answers.restart),
      [WS_METHODS.providerAuthCancel]: answer(answers.cancel),
      [WS_METHODS.providerAuthLogout]: answer(answers.logout),
      [WS_METHODS.providerAuthConfirm]: answer(answers.confirm),
      [WS_METHODS.serverUpdateSettings]: answer(answers.updateSettings),
      [WS_METHODS.providerAuthSubscribe]: () => AtomRegistry.toStream(appAtomRegistry, auth),
      [WS_METHODS.providerInstallSubscribe]: () => Stream.never,
    },
    initialConfig: Effect.never,
  };
  const supervisor = Effect.all({
    state: SubscriptionRef.make({ phase: "connected" }),
    session: SubscriptionRef.make(Option.some(session)),
  }).pipe(
    Effect.map(
      (refs) =>
        ({
          target: { environmentId },
          ...refs,
        }) as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"],
    ),
  );
  const connection = Context.make(EnvironmentRegistry.EnvironmentRegistry, {
    run: (_id: unknown, effect: Effect.Effect<unknown>) =>
      Effect.provideServiceEffect(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_id: unknown, stream: Stream.Stream<unknown>) =>
      Stream.unwrap(
        Effect.map(supervisor, (service) =>
          Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, service),
        ),
      ),
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
  appAtomRegistry
    .ensureNode(connectionAtomRuntime)
    .setInitialValue(AsyncResult.success(connection as never));
  appAtomRegistry.ensureNode(environmentSession.sessionStateAtom(environmentId)).setInitialValue(
    AsyncResult.success({
      authenticated: true,
      scopes: AuthStandardClientScopes,
    } as never),
  );
  const publishProviders = (providers: ReadonlyArray<ServerProvider>) =>
    appAtomRegistry.ensureNode(serverEnvironment.configValueAtom(environmentId)).setInitialValue({
      environment: { environmentId, capabilities: { providerAccountFolders: true } },
      settings: DEFAULT_SERVER_SETTINGS,
      providers,
    } as never);
  publishProviders([]);
  return {
    ...answers,
    environmentId,
    render: () =>
      render(
        <AppAtomRegistryProvider>
          <AddAccount environmentId={environmentId} />
        </AppAtomRegistryProvider>,
      ),
    publishProviders: (providers: ReadonlyArray<ServerProvider>) =>
      act(async () => publishProviders(providers)),
    publishAuth: (patch: Partial<ProviderAuthState>) =>
      act(() => appAtomRegistry.set(auth, authState(patch))),
  };
}

describe("adding an account", () => {
  it("cancels a sign-in that was still starting when the window was closed", async () => {
    const device = openDevice("late-cancel");
    const start = Promise.withResolvers<ProviderAuthState>();
    device.start.mockReturnValue(start.promise);
    await using _screen = await device.render();
    await click("Start");
    await vi.waitFor(() => expect(device.start).toHaveBeenCalledOnce());
    await click("Cancel");
    await expect.element(page.getByText("Cancelling…")).toBeVisible();
    expect(device.cancel).not.toHaveBeenCalled();

    await act(async () => start.resolve(authState({ phase: "starting", flowId: "late" })));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    const { windowId } = device.start.mock.calls[0]![0] as { readonly windowId: string };
    expect(windowId).toMatch(/^[\w-]{16,}$/);
    expect(device.cancel).toHaveBeenCalledWith({ instanceId, flowId: "late", windowId });
  });

  it("keeps the window open, and closable, when a cancel does not go through", async () => {
    const device = openDevice("failed-cancel");
    device.cancel.mockRejectedValue(failure);
    await using _screen = await device.render();
    await click("Start");
    await device.publishAuth({ interaction: deviceCode });
    await click("Cancel");
    await expect.element(page.getByText(/^Could not cancel the sign-in/)).toBeVisible();
    await click("Try again");
    await vi.waitFor(() => expect(device.cancel).toHaveBeenCalledTimes(2));
    await click("Close");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("points to the other window instead of offering to cancel its sign-in", async () => {
    const device = openDevice("elsewhere");
    await using _screen = await device.render();
    await click("Resume");
    await device.publishAuth({ flowId: null });
    await expect.element(page.getByText("This sign-in is open in another window")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Cancel", exact: true }))
      .not.toBeInTheDocument();
    await click("Close");
    expect(device.cancel).not.toHaveBeenCalled();
  });

  it("restarts on the server and confirms the very sign-in it shows", async () => {
    const device = openDevice("confirm");
    await using _screen = await device.render();
    await click("Resume");
    await device.publishProviders([
      provider(instanceId, { status: "authenticated", email: "sam.work@example.org" }),
    ]);
    await device.publishAuth({ phase: "succeeded" });
    await click("Use another account");
    await vi.waitFor(() => expect(device.restart).toHaveBeenCalledOnce());
    expect(device.logout).not.toHaveBeenCalled();
    await device.publishAuth({ phase: "succeeded", flowId: "flow-2" });
    device.confirm.mockRejectedValueOnce(
      new ProviderSetupError({ instanceId, operation: "confirmChanged", detail: "Made-up change" }),
    );
    await click("Yes, add it");
    await expect.element(page.getByText(/^The sign-in changed/)).toBeVisible();
    await click("Yes, add it");
    await expect.element(page.getByText("Account added")).toBeVisible();
    expect(device.confirm).toHaveBeenLastCalledWith({
      instanceId,
      flowId: "flow-2",
      email: "sam.work@example.org",
      displayName: "sa••@ex••.org",
    });
    expect(device.updateSettings).not.toHaveBeenCalled();
  });

  it("shows neither the device code nor the email in broadcast mode", async () => {
    const device = openDevice("broadcast", { broadcastMode: true });
    await using _screen = await device.render();
    await click("Resume");
    await device.publishAuth({ interaction: deviceCode });
    await expect.element(page.getByRole("button", { name: "Copy code" })).toBeVisible();
    expect(document.body.innerHTML).not.toContain(deviceCode.userCode);
    await device.publishProviders([
      provider(instanceId, { status: "authenticated", email: "sam.work@example.org" }),
    ]);
    await device.publishAuth({ phase: "succeeded" });
    await expect.element(page.getByText("Is this the right account?")).toBeVisible();
    expect(document.body.innerHTML).not.toContain("sam.work");
  });

  it("signs the Add provider window's Codex account in to a new folder, not a typed one", async () => {
    const device = openDevice("typed-folder");
    device.createFolder.mockRejectedValueOnce(failure);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AddProviderInstanceDialog
          open
          environmentId={device.environmentId}
          environmentLabel="Remote device"
          onOpenChange={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await click("Configure manually");
    await click("Next");
    for (const field of ["homePath", "shadowHomePath"]) {
      const input = document.querySelector<HTMLInputElement>(`input[id$="${field}"]`);
      expect(input, field).not.toBeNull();
      await page.elementLocator(input!).fill("~/.codex_personal");
    }
    await click("Back");
    await click("Back");
    await click("Sign in to Codex");
    await vi.waitFor(() => expect(device.createFolder).toHaveBeenCalledOnce());
    expect(device.updateSettings).not.toHaveBeenCalled();
    await click("Sign in to Codex");

    await vi.waitFor(() => expect(device.updateSettings).toHaveBeenCalledOnce());
    const saved = device.updateSettings.mock.calls[0]![0].providerInstanceMutation as {
      readonly instanceId: ProviderInstanceId;
      readonly instance: ProviderInstanceConfig;
    };
    expect(saved.instance).toMatchObject({
      accountSetup: "done",
      config: { setupMode: "existing", homePath },
    });
    expect(saved.instance.config).not.toHaveProperty("shadowHomePath");
    await device.publishProviders([provider(saved.instanceId, { status: "unauthenticated" })]);
    await device.publishAuth({
      phase: "idle",
      flowId: null,
      methods: [{ id: "chatgpt", name: "ChatGPT account", description: null, type: "agent" }],
    });
    await click("Sign in");
    await vi.waitFor(() =>
      expect(device.start).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ instanceId: saved.instanceId, exclusive: true }),
      ),
    );
  });

  it("stops using both accounts that share a folder, one after the other", async () => {
    const device = openDevice("shared-folder");
    const [first, second] = [instanceId, ProviderInstanceId.make("codex_ba9876543210")];
    const dialogFor = (usedBy: ReadonlyArray<ProviderInstanceId>) => {
      const [row] = foundAccountRows(
        [
          {
            id: "0".repeat(32),
            driver: codex,
            folder: homePath,
            linkedFrom: [],
            problem: null,
            inConcordia: true,
            usedBy,
            signIn: { status: "concordia" },
            lastUsedAt: null,
            size: { bytes: 1, complete: true },
            keepReason: "concordia",
          },
        ],
        {},
        [],
      );
      return (
        <AppAtomRegistryProvider>
          <RemoveAccountDialog
            environmentId={device.environmentId}
            remoteLabel={null}
            row={row!}
            replaced={false}
            onClose={() => {}}
          />
        </AppAtomRegistryProvider>
      );
    };
    const removed = () =>
      device.updateSettings.mock.calls.map(([input]) => input.providerInstanceMutation);
    await using screen = await render(dialogFor([first, second]));
    await click("Stop using");
    await vi.waitFor(() => expect(removed()).toEqual([{ operation: "remove", instanceId: first }]));
    // The list answers without the first account.
    await screen.rerender(dialogFor([second]));
    await expect
      .element(page.getByRole("button", { name: "Stop using", exact: true }))
      .toBeEnabled();
    await click("Stop using");
    await vi.waitFor(() =>
      expect(removed().at(-1)).toEqual({ operation: "remove", instanceId: second }),
    );
  });
});

it("keeps keyboard focus on an account that reaches the end of the switch order", async () => {
  const accounts = ["Home", "Work"].map((name) => ({
    instanceId: ProviderInstanceId.make(`codex_${name.toLowerCase()}`),
    driver: codex,
    name,
    state: "ready" as const,
    resetsAt: null,
    role: null,
    onlyByHand: false,
  }));
  const onMove = vi.fn();
  const order = (listed: typeof accounts) => (
    <AccountOrder
      driver={codex}
      accounts={listed}
      disabled={false}
      onMove={onMove}
      onRemove={vi.fn()}
    />
  );
  await using screen = await render(order(accounts));
  const down = page.getByRole("button", { name: "Move Home down" });
  down.element().focus();
  await userEvent.keyboard("{Enter}");
  expect(onMove).toHaveBeenCalledOnce();

  await screen.rerender(order(accounts.toReversed()));
  await expect.element(down).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(onMove).toHaveBeenCalledOnce();
});
