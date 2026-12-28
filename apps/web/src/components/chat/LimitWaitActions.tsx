import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { resolveProviderInstanceDisplayName } from "@concordia/client-runtime/state/provider-instance-display";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  isProviderAvailable,
  type ModelSelection,
  type OrchestrationV2AccountRoutingUpdate,
  type OrchestrationV2AccountWait,
  resolveProjectProviderInstanceEnabled,
  type RunId,
  type ScopedThreadRef,
  type ServerConfig,
} from "@concordia/contracts";
import { accountRole } from "@concordia/shared/accountRoles";
import {
  accountsLeft,
  accountSwitchEnabled,
  accountSwitchOrderFor,
  canTakeOver,
  modeOnAccount,
  paidByPlan,
  selectionOnAccount,
} from "@concordia/shared/accountSwitch";
import { modelOf } from "@concordia/shared/modelStandIns";
import { exhaustedUsageWindow } from "@concordia/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { ACCOUNT_ROLE_COPY } from "../../accountRoleCopy";
import { useNowMinute } from "../../hooks/useNowMinute";
import { newMessageId } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";

type ThreadShell = NonNullable<ReturnType<typeof useThreadShell>>;

/** The accounts a person can send the chat to now, of any provider, that are not known to be used up. */
function otherAccounts(
  { settings, providers }: Pick<ServerConfig, "settings" | "providers">,
  thread: ThreadShell,
  /** Set while the server moves the chat by itself, as soon as an account it may use is free. */
  movesFrom: OrchestrationV2AccountWait | undefined,
  /** The server moves a chat held back by its role, and only to an account it knows is signed in. */
  serverMoves: boolean,
  nowMs: number,
) {
  const { modelSelection, projectId, interactionMode, runtimeMode } = thread;
  const { instanceId } = modelSelection;
  const driver =
    providers.find((entry) => entry.instanceId === instanceId)?.driver ?? movesFrom?.driver;
  const role = accountRole(settings, instanceId) ?? movesFrom?.role;
  const left = accountsLeft(
    { settings, providers },
    thread.accountRouting,
    thread.accountRouting?.latest?.usedInstanceIds,
  );
  const order =
    movesFrom === undefined || driver === undefined ? [] : accountSwitchOrderFor(settings, driver);
  return providers.flatMap((provider) => {
    // The chat would have gone on with one of these, so each is at its limit or not ready.
    if (
      order.includes(provider.instanceId) &&
      paidByPlan(provider) &&
      selectionOnAccount({ settings, providers }, modelSelection, provider) !== null &&
      canTakeOver(settings, { role, driver, left }, provider)
    )
      return [];
    const selection = selectionOnAccount({ settings, providers }, modelSelection, provider, {
      removedDriver: driver,
      byHand: true,
    });
    return selection !== null &&
      provider.instanceId !== instanceId &&
      provider.enabled &&
      provider.installed &&
      isProviderAvailable(provider) &&
      (serverMoves
        ? provider.auth.status === "authenticated"
        : provider.auth.status !== "unauthenticated") &&
      resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId) &&
      !(interactionMode === "plan" && provider.showInteractionModeToggle === false) &&
      modeOnAccount(provider, runtimeMode) !== null &&
      exhaustedUsageWindow(provider, nowMs, selection.model) === undefined
      ? [
          {
            provider,
            role: accountRole(settings, provider.instanceId),
            /** Named when the chat cannot keep its own. */
            model:
              provider.driver === driver && selection.model === modelSelection.model
                ? null
                : (modelOf([provider], provider.driver, selection.model)?.name ?? selection.model),
            costsExtra: !paidByPlan(provider),
            selection,
          },
        ]
      : [];
  });
}

/** The three ways on for a chat at a usage limit: now, not at all, or with another account. */
export function LimitWaitActions({
  threadRef,
  runId,
  resumes,
  canResumeLater,
  onResumes,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly runId: RunId;
  /** The chat goes on by itself later. */
  readonly resumes: boolean;
  /** There is still a later time to go on at. */
  readonly canResumeLater: boolean;
  readonly onResumes: (enabled: boolean) => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const thread = useThreadShell(threadRef);
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const config = useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId));
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [pending, setPending] = useState<"start" | "later" | null>(null);
  if (thread === null || config === null) return null;
  const disabled = !allowed || pending !== null;
  const { wait: lastWait, stay } = thread.accountRouting ?? {};
  // While this is set, the server looks for the account the chat goes on with.
  const wait =
    lastWait?.runId === runId && stay !== true && accountSwitchEnabled(config.settings)
      ? lastWait
      : undefined;
  const byRole = wait?.role !== undefined;
  const accounts = otherAccounts(config, thread, resumes ? wait : undefined, byRole, nowMs);

  const start = async (modelSelection?: ModelSelection) => {
    const routing: OrchestrationV2AccountRoutingUpdate | null =
      modelSelection === undefined
        ? // Another account is free first, and only the server knows whether it still is.
          wait !== undefined &&
          wait.instanceId !== thread.modelSelection.instanceId &&
          wait.availableAt !== null &&
          Date.parse(wait.availableAt) <= Date.now()
          ? { resumeWait: { runId, enabled: true } }
          : null
        : // A chat held back by its role must not go back from the account a person chose.
          byRole
          ? { goOnWith: { runId, instanceId: modelSelection.instanceId } }
          : null;
    setPending("start");
    const result =
      routing === null
        ? await startTurn({
            environmentId: threadRef.environmentId,
            input: {
              threadId: threadRef.threadId,
              manualContinuationOfRunId: runId,
              ...(modelSelection === undefined ? {} : { modelSelection }),
              message: { messageId: newMessageId(), role: "user", text: "", attachments: [] },
              runtimeMode: thread.runtimeMode,
              interactionMode: thread.interactionMode,
              dispatchMode: "start",
            },
          })
        : await update({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId, accountRouting: routing },
          });
    setPending(null);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`Could not resume chat.`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
    });
  };
  const toggleLater = async () => {
    setPending("later");
    try {
      await onResumes(!resumes);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Could not change when this chat goes on`,
        description: thrownErrorMessage(cause, m) ?? gt`An error occurred.`,
      });
    }
    setPending(null);
  };
  return (
    <>
      <InlineButton touchTarget="padded" disabled={disabled} onClick={() => void start()}>
        {pending === "start" ? gt`Resuming...` : gt`Continue now`}
      </InlineButton>
      {resumes || canResumeLater ? (
        <InlineButton touchTarget="padded" disabled={disabled} onClick={() => void toggleLater()}>
          {pending === "later"
            ? gt`Saving...`
            : resumes
              ? gt`Do not continue then`
              : gt`Continue then`}
        </InlineButton>
      ) : null}
      <Menu>
        <MenuTrigger
          disabled={disabled}
          render={
            <InlineButton touchTarget="padded">
              {gt`Another account`}
              <ChevronDownIcon aria-hidden className="size-3.5 text-muted-foreground" />
            </InlineButton>
          }
        />
        <MenuPopup align="end">
          {accounts.map(({ provider, role, model, costsExtra, selection }) => (
            <MenuItem key={provider.instanceId} onClick={() => void start(selection)}>
              {resolveProviderInstanceDisplayName(provider)}
              {role === undefined && model === null && !costsExtra ? null : (
                <MenuItemDetail>
                  {[
                    model,
                    role === undefined ? null : m(ACCOUNT_ROLE_COPY[role].name),
                    costsExtra ? gt`can cost extra` : null,
                  ]
                    .filter((part) => part !== null)
                    .join(" · ")}
                </MenuItemDetail>
              )}
            </MenuItem>
          ))}
          {accounts.length > 0 ? <MenuSeparator /> : null}
          <MenuItem
            onClick={() =>
              void navigate({
                to: "/settings/accounts",
                search: { environmentId: threadRef.environmentId },
              })
            }
          >
            <PlusIcon aria-hidden />
            {gt`Add account`}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}
