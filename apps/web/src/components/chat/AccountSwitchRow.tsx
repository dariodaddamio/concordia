import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2AccountRoutingUpdate,
  type OrchestrationV2AccountSwitch,
  type ScopedThreadRef,
} from "@concordia/contracts";
import type { TimestampFormat } from "@concordia/contracts/settings";
import { useGT, useMessages } from "gt-react";
import { ArrowRightLeftIcon } from "lucide-react";
import { useState } from "react";

import { useDeadlinePassed } from "../../hooks/useDeadline";
import { useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import { switchRowChoices } from "./accountSwitchRow.logic";
import { runtimeModeConfig } from "./runtimeModeConfig";
import { TimelineRowTimestamp } from "./TimelineRowParts";
import { WorkLogRow } from "./WorkLog";

/** The one row of a turn that went on under another account. */
export function AccountSwitchRow({
  accountSwitch,
  threadRef,
  createdAt,
  timestampFormat,
}: {
  readonly accountSwitch: OrchestrationV2AccountSwitch;
  readonly threadRef: ScopedThreadRef | null;
  readonly createdAt: string;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const m = useMessages();
  const { fromLabel: from, toLabel: to, toModel: model, runtimeMode, resetAt } = accountSwitch;
  const resetPassed = useDeadlinePassed(resetAt === null ? null : Date.parse(resetAt));
  const time =
    resetAt === null
      ? null
      : formatUpcomingTimestamp(resetAt, timestampFormat, undefined, undefined, m);
  return (
    <WorkLogRow
      data-v2-item-type="account_switch"
      wrapLabel
      icon={
        <span className="flex size-4 items-center justify-center text-icon-muted">
          <ArrowRightLeftIcon aria-hidden className="block size-4 shrink-0 stroke-2" />
        </span>
      }
      label={
        <span className="wrap-anywhere">
          {model === undefined
            ? gt`${{ from }} reached its limit. This chat goes on with ${{ to }}.`
            : gt`${{ from }} is at its limit. ${{ to }} goes on with ${{ model }}.`}{" "}
          {runtimeMode === undefined ? null : (
            <>
              {gt`${{ to }} does not offer the permission mode of this chat, so it runs in the stricter mode ${{ mode: m(runtimeModeConfig[runtimeMode].label) }}.`}{" "}
            </>
          )}
          <span className="opacity-70">
            {time === null
              ? gt`${{ from }} did not say when it resets.`
              : resetPassed
                ? gt`${{ from }} has reset: ${{ time }}.`
                : gt`${{ from }} resets: ${{ time }}.`}
          </span>
        </span>
      }
      trailing={
        <TimelineRowTimestamp
          createdAt={createdAt}
          timestampFormat={timestampFormat}
          alwaysVisible
        />
      }
    >
      {threadRef === null ? null : (
        <AccountSwitchActions accountSwitch={accountSwitch} threadRef={threadRef} />
      )}
    </WorkLogRow>
  );
}

/** The way back, on the row of the switch the chat still runs on. */
function AccountSwitchActions({
  accountSwitch,
  threadRef,
}: {
  readonly accountSwitch: OrchestrationV2AccountSwitch;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useThreadShell(threadRef);
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const config = useAtomValue(serverEnvironment.configValueAtom(threadRef.environmentId));
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);
  const choices =
    thread === null || config === null || !allowed
      ? null
      : switchRowChoices(accountSwitch, thread, config);
  if (choices === null) return null;
  const { account, canGoBack, goesBack } = choices;
  const save = async (accountRouting: OrchestrationV2AccountRoutingUpdate) => {
    setPending(true);
    const result = await update({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, accountRouting },
    });
    setPending(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`Could not change the account of this chat`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
    });
  };
  return (
    <div className="ms-7.5 flex flex-wrap items-center gap-x-3 gap-y-1 pb-1 text-sm">
      {goesBack ? (
        <span className="text-muted-foreground wrap-anywhere">
          {gt`Once ${{ account }} is free again, your next message goes there.`}
        </span>
      ) : null}
      {canGoBack ? (
        <InlineButton
          touchTarget="padded"
          disabled={pending}
          onClick={() => void save({ goBack: !goesBack })}
        >
          {goesBack ? gt`Do not go back` : gt`Go back when ${{ account }} is free again`}
        </InlineButton>
      ) : null}
      <InlineButton
        touchTarget="padded"
        disabled={pending}
        onClick={() => void save({ stay: true })}
      >
        {gt`Stay on this account`}
      </InlineButton>
    </div>
  );
}
