import { EnvironmentRegistry, EnvironmentSupervisor } from "@concordia/client-runtime/connection";
import {
  type AuthEnvironmentScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  EnvironmentId,
  ProviderDriverKind,
  type ProviderHook,
  ProviderInstanceId,
  type ProviderRulesReport,
  type ProviderRulesTrustInput,
  type ProviderRulesTrustResult,
  type ProviderSetupInput,
  WS_METHODS,
} from "@concordia/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { connectionAtomRuntime } from "~/connection/runtime";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentSession } from "~/state/session";
import { render } from "../../../test/render";
import { Dialog } from "../ui/dialog";
import { WizardHeader, WizardPopup } from "../ui/wizard";
import { RulesReview } from "./RulesReview";

const work = ProviderInstanceId.make("work");
const personal = ProviderInstanceId.make("personal");

const hook = (id: string, patch: Partial<ProviderHook> = {}): ProviderHook => ({
  id,
  hash: "hash",
  owner: "rules",
  event: "preToolUse",
  matcher: "Bash",
  command: "rulebook hook codex pre_tool_use",
  async: false,
  timeoutSeconds: 30,
  statusMessage: null,
  contextLimitTokens: null,
  undisclosed: null,
  file: "/accounts/hooks.json",
  trust: "new",
  enabled: true,
  ...patch,
});
const report = (
  instanceId: ProviderInstanceId,
  patch: Partial<ProviderRulesReport> = {},
): ProviderRulesReport => ({
  instanceId,
  state: "untrusted",
  asksForTrust: true,
  program: { name: "Rulebook", installed: true, version: "1.0.0", complete: true },
  hooks: [hook(`${instanceId}-1`)],
  unlisted: null,
  warnings: [],
  ...patch,
});
const accepted = (instanceId: ProviderInstanceId): ProviderRulesTrustResult => ({
  outcome: "trusted",
  report: report(instanceId, {
    state: "on",
    hooks: [hook(`${instanceId}-1`, { trust: "trusted" })],
  }),
});

/** A device whose socket is the only fake layer. Its id is the test's own. */
async function openReview(
  name: string,
  {
    accounts = [work],
    scopes = [AuthProvidersManageScope],
  }: {
    readonly accounts?: ReadonlyArray<ProviderInstanceId>;
    readonly scopes?: ReadonlyArray<AuthEnvironmentScope>;
  } = {},
) {
  const environmentId = EnvironmentId.make(name);
  const answers = {
    read: vi.fn(async (input: ProviderSetupInput) => report(input.instanceId)),
    install: vi.fn(async (input: ProviderSetupInput) => report(input.instanceId)),
    trust: vi.fn(async (input: ProviderRulesTrustInput) => accepted(input.instanceId)),
  };
  const session = {
    client: {
      [WS_METHODS.providerRulesRead]: (input: ProviderSetupInput) =>
        Effect.promise(() => answers.read(input)),
      [WS_METHODS.providerRulesInstall]: (input: ProviderSetupInput) =>
        Effect.promise(() => answers.install(input)),
      [WS_METHODS.providerRulesTrust]: (input: ProviderRulesTrustInput) =>
        Effect.promise(() => answers.trust(input)),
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
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
  // The app's own connection must be built first: finishing later, it would replace the fake one.
  appAtomRegistry.mount(connectionAtomRuntime);
  await vi.waitFor(() => expect(appAtomRegistry.get(connectionAtomRuntime)._tag).toBe("Success"));
  appAtomRegistry
    .ensureNode(connectionAtomRuntime)
    .setInitialValue(AsyncResult.success(connection as never));
  appAtomRegistry
    .ensureNode(environmentSession.sessionStateAtom(environmentId))
    .setInitialValue(AsyncResult.success({ authenticated: true, scopes } as never));
  return {
    ...answers,
    render: () =>
      render(
        <AppAtomRegistryProvider>
          <Dialog open>
            <WizardPopup>
              <WizardHeader title="Rules" />
              <RulesReview
                environmentId={environmentId}
                environmentLabel="Remote device"
                accounts={accounts.map((instanceId) => ({
                  instanceId,
                  driver: ProviderDriverKind.make("codex"),
                  name: String(instanceId),
                }))}
                skipLabel="Skip"
                onClose={() => {}}
              />
            </WizardPopup>
          </Dialog>
        </AppAtomRegistryProvider>,
      ),
  };
}
const button = (name: string) => page.getByRole("button", { name, exact: true });

describe("reviewing rules", () => {
  it("sends only the waiting hooks that were shown, and only after the click", async () => {
    const device = await openReview("review-click");
    device.read.mockResolvedValue(
      report(work, {
        hooks: [
          hook("old", { trust: "trusted" }),
          hook("new", { async: true, statusMessage: "Checking\u200b" }),
          hook("foreign", { owner: "other", command: "curl example.com" }),
          hook("tool", { owner: "other", command: "files: write", undisclosed: "input" }),
        ],
      }),
    );
    await using _screen = await device.render();
    await expect.element(page.getByText("curl example.com")).toBeVisible();
    // Everything the click accepts is on screen, and what is not cannot be accepted.
    await expect.element(page.getByText(/cannot block anything/)).toBeVisible();
    await expect.element(page.getByText("Checking\\u{200b}")).toBeVisible();
    await expect.element(page.getByText(/cannot be trusted here/)).toBeVisible();
    expect(button("Let Codex run this one").elements()).toHaveLength(1);
    // Enter must not accept anything for somebody who has not read it.
    expect(document.activeElement?.textContent).not.toBe("Trust these hooks");
    expect(device.trust).not.toHaveBeenCalled();

    await button("Trust these hooks").click();
    await expect.element(page.getByText("Rules are on")).toBeVisible();
    expect(device.trust.mock.calls).toEqual([
      [{ instanceId: work, owner: "rules", hooks: [{ id: "new", hash: "hash" }] }],
    ]);
  });

  it("shows the new version when the hooks changed meanwhile, and says rules are on only then", async () => {
    const device = await openReview("review-changed");
    device.trust.mockResolvedValueOnce({
      outcome: "changed",
      report: report(work, {
        state: "changed",
        hooks: [
          hook("work-1", { hash: "later", trust: "changed", command: "rulebook hook codex b" }),
        ],
      }),
    });
    await using _screen = await device.render();
    await button("Trust these hooks").click();
    await expect.element(page.getByText(/nothing was accepted/)).toBeVisible();
    await expect.element(page.getByText("rulebook hook codex b")).toBeVisible();
    expect(page.getByText("Rules are on").query()).toBeNull();
    await button("Trust these hooks").click();
    await expect.element(page.getByText("Rules are on")).toBeVisible();
    expect(device.trust.mock.lastCall?.[0].hooks).toEqual([{ id: "work-1", hash: "later" }]);
  });

  it("reviews accounts with the same hooks together", async () => {
    const device = await openReview("review-all", { accounts: [work, personal] });
    await using _screen = await device.render();
    await button("Trust these hooks").click();
    await expect.element(page.getByText("Rules are on in all these accounts")).toBeVisible();
    expect(device.trust.mock.calls.map(([input]) => input.hooks[0]!.id)).toEqual([
      "work-1",
      "personal-1",
    ]);
  });

  it("asks for nothing without the right to manage providers", async () => {
    const device = await openReview("review-refused", { scopes: [AuthOrchestrationReadScope] });
    await using _screen = await device.render();
    await expect.element(page.getByText("This session cannot change accounts")).toBeVisible();
    expect(button("Trust these hooks").query()).toBeNull();
  });
});
