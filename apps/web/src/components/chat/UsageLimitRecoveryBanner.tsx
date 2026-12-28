import { mSource, useMessages, T, msg, useGT } from "gt-react";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import type { MessageResolver } from "~/i18n/messages";
import {
  type AccountRole,
  type OrchestrationV2AccountWait,
  type OrchestrationV2LimitRecovery,
  type OrchestrationV2LimitRecoveryUpdate,
  type RunId,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { type TimestampFormat } from "@concordia/contracts/settings";
import { deadlineStore } from "@concordia/client-runtime/clock";
import { HELD_LAUNCH_CODE } from "@concordia/shared/accountSwitch";
import { limitRecoveryOwnsSnooze } from "@concordia/client-runtime/state/thread-execution";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@concordia/shared/usageLimits";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { ACCOUNT_ROLE_COPY } from "../../accountRoleCopy";
import { OpenAI } from "../Icons";
import { ChatGptUsageButton } from "../settings/ChatGptUsageButton";
import { Button, InlineButton } from "../ui/button";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { LimitWaitActions } from "./LimitWaitActions";
import { copyAdminRequest } from "./ThreadErrorBanner";

/** Why a chat waits although accounts of another role are free. */
export const noAccountOfRoleLine = (
  role: AccountRole,
  resolve: MessageResolver,
  otherProviderOnly: boolean,
): string =>
  resolve(
    otherProviderOnly
      ? msg`This account has the role ${{ role: resolve(ACCOUNT_ROLE_COPY[role].name) }}, so only its own provider could go on. You chose "Only with another provider".`
      : msg`No other ${{ role: resolve(ACCOUNT_ROLE_COPY[role].name) }} account of this provider is free.`,
  );

/** The account a chat waits for and from when, in the words every place uses for it. */
export function accountWaitLine(
  account: string,
  time: string,
  resumes: boolean,
  resolve: MessageResolver,
  retry = false,
): string {
  return resumes
    ? retry
      ? resolve(msg`Tries again with ${{ account }}: ${{ time }}`)
      : resolve(msg`Goes on with ${{ account }}: ${{ time }}`)
    : resolve(msg`${{ account }} resets first: ${{ time }}`);
}

type RecoveryProps = {
  threadRef: ScopedThreadRef;
  runId: RunId;
  errorCode: string | null;
  resetAt: string | null;
  stoppedAt: string;
  settled: boolean;
  requestPending: boolean;
  snoozedUntil: string | null;
  recovery: OrchestrationV2LimitRecovery | null;
  /** The name of the account the chat stopped on. */
  account: string;
  /** Set when no account can take over: the first that can, and whether the chat goes on then. */
  wait: OrchestrationV2AccountWait | null;
  /** The choice at a limit, which is why an account with a role waits. */
  otherProviderOnly?: boolean;
  timestampFormat: TimestampFormat;
  resetPassed?: boolean;
  displayPassed?: boolean;
  onChange: (recovery: OrchestrationV2LimitRecoveryUpdate) => Promise<void>;
  onResumeWait: (enabled: boolean) => Promise<void>;
};

function parseEpochMs(isoDate: string | null): number | null {
  if (isoDate === null) return null;
  const parsed = Date.parse(isoDate);
  return Number.isFinite(parsed) ? parsed : null;
}

function limitRecoveryScheduleState(
  props: Pick<
    RecoveryProps,
    "runId" | "resetAt" | "stoppedAt" | "settled" | "requestPending" | "recovery" | "snoozedUntil"
  >,
) {
  // The server refuses recovery changes while a request is pending.
  const canSchedule = !props.settled && !props.requestPending;
  const recovery = props.recovery?.runId === props.runId ? props.recovery : null;
  const resumes = canSchedule && recovery?.autoResume === true;
  const resumeAt = resumes ? recovery.resetAt : props.resetAt;
  const displayAt =
    resumes &&
    resumeAt &&
    props.snoozedUntil &&
    Date.parse(props.snoozedUntil) > Date.parse(resumeAt)
      ? props.snoozedUntil
      : resumeAt;
  return { canSchedule, resumes, displayAt, gaveUp: recovery?.gaveUp === true && !resumes };
}

export function useUsageLimitRecoveryBannerItem(
  props: RecoveryProps | null,
  providedResolve?: MessageResolver,
): ComposerBannerStackItem | null {
  const currentMessages = useMessages();
  const resolve = providedResolve ?? currentMessages;
  const displayAt = props === null ? null : limitRecoveryScheduleState(props).displayAt;
  const resetPassed = useDeadlinePassed(props === null ? null : parseEpochMs(props.resetAt));
  const displayPassed = useDeadlinePassed(parseEpochMs(displayAt));
  const waitPassed = useDeadlinePassed(parseEpochMs(props?.wait?.availableAt ?? null));
  if (props === null) return null;
  if (props.wait !== null) return accountWaitBannerItem(props, props.wait, waitPassed, resolve);
  return usageLimitRecoveryBannerItem({ ...props, resetPassed, displayPassed }, resolve);
}

function accountWaitBannerItem(
  props: RecoveryProps,
  wait: OrchestrationV2AccountWait,
  passed: boolean,
  resolve: MessageResolver,
): ComposerBannerStackItem {
  const { label: account, availableAt } = wait;
  const gaveUp = limitRecoveryScheduleState(props).gaveUp && !wait.resume;
  const time =
    availableAt === null
      ? null
      : formatUpcomingTimestamp(availableAt, props.timestampFormat, undefined, undefined, resolve);
  // Free accounts of another role stay unused, so the chat says why it waits all the same.
  const heldBy = passed || gaveUp ? undefined : wait.role;
  return {
    id: `usage-limit-recovery:${props.runId}`,
    variant: "warning",
    group: "environment",
    icon: <GaugeIcon />,
    // Narrow screens fold the description away, so the title names the account and the time.
    title: gaveUp
      ? resolve(msg("Still at the usage limit after several tries"))
      : passed
        ? resolve(msg`${{ account }} can go on now`)
        : time === null
          ? resolve(msg("No account can go on yet"))
          : accountWaitLine(account, time, wait.resume, resolve),
    description: gaveUp
      ? resolve(msg("This chat waits for you."))
      : passed
        ? wait.resume
          ? resolve(msg("This chat goes on in a moment."))
          : resolve(msg("This chat waits for you."))
        : time === null
          ? resolve(msg("No account said when it resets. Retry later."))
          : heldBy !== undefined
            ? undefined
            : resolve(msg("No account that can go on by itself is free.")),
    // On a line of its own: beside the buttons there is no room left for it.
    ...(heldBy === undefined
      ? {}
      : {
          children: (
            <p className="ps-7 pb-1 text-muted-foreground text-xs">
              {noAccountOfRoleLine(heldBy, resolve, props.otherProviderOnly === true)}
            </p>
          ),
        }),
    actions:
      props.settled || props.requestPending ? null : (
        <span className={ACTIONS_CLASS}>
          <LimitWaitActions
            key={wait.runId}
            threadRef={props.threadRef}
            runId={props.runId}
            resumes={wait.resume}
            canResumeLater={time !== null && !passed && !gaveUp}
            onResumes={props.onResumeWait}
          />
        </span>
      ),
  };
}

// Inline errors would widen the actions column and crush the title.
const ACTIONS_CLASS = "flex flex-wrap items-center gap-x-3 gap-y-1 px-1";

function usageLimitRecoveryBannerItem(
  props: RecoveryProps,
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  const { runId, errorCode, resetAt, timestampFormat } = props;
  const { canSchedule, resumes, displayAt, gaveUp } = limitRecoveryScheduleState(props);
  const resetAtMs = parseEpochMs(resetAt);
  const displayAtMs = parseEpochMs(displayAt);
  const resetPassed = props.resetPassed ?? (resetAtMs !== null && resetAtMs <= Date.now());
  const displayPassed = props.displayPassed ?? (displayAtMs !== null && displayAtMs <= Date.now());
  const workspaceLimit = errorCode === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;
  const chatGptLimit = workspaceLimit || errorCode === CHATGPT_USAGE_LIMIT_CODE;
  const recoveryActions = canSchedule ? (
    <RecoveryActions key={`${runId}:${resetAt}`} {...props} resumes={resumes} gaveUp={gaveUp} />
  ) : null;
  const resumesUpcoming = resumes && !displayPassed;
  const shownAt = resumesUpcoming ? displayAt : resetAt;
  const formattedTime = shownAt
    ? formatUpcomingTimestamp(shownAt, timestampFormat, undefined, undefined, resolve)
    : null;
  const resetDescription =
    formattedTime !== null
      ? resumesUpcoming
        ? resolve(msg`Resumes ${{ time: formattedTime }}`)
        : resetPassed
          ? resolve(msg`Reset ${{ time: formattedTime }}`)
          : resolve(msg`Resets ${{ time: formattedTime }}`)
      : resolve(msg("Reset time unavailable; retry manually"));
  if (!chatGptLimit) {
    const limitReached = resolve(msg("Usage limit reached"));
    const item = {
      id: `usage-limit-recovery:${runId}`,
      variant: "warning",
      group: "environment",
      icon: <GaugeIcon />,
      actions: recoveryActions,
    } as const;
    if (gaveUp) {
      return {
        ...item,
        title: resolve(msg("Still at the usage limit after several tries")),
        description: resolve(msg("This chat waits for you.")),
      };
    }
    if (resumes && displayPassed) {
      return {
        ...item,
        title: resolve(msg`${{ account: props.account }} can go on now`),
        description: resolve(msg("This chat goes on in a moment.")),
      };
    }
    // The person did not pick this wait: a turn that never started has only this to explain it.
    const waitsForStart = errorCode === HELD_LAUNCH_CODE && !resetPassed;
    if (formattedTime === null || !(resumes || waitsForStart)) {
      return { ...item, title: limitReached, description: resetDescription };
    }
    const retry = resumes && Date.parse(props.recovery?.resetAt ?? "") !== resetAtMs;
    return {
      ...item,
      title: accountWaitLine(props.account, formattedTime, resumes, resolve, retry),
      description: !retry
        ? limitReached
        : resetAtMs === null
          ? resolve(msg("The provider did not say when the limit resets."))
          : resolve(msg("The limit was still there at the last try.")),
    };
  }
  // OpenAI's partner guidelines specify this ChatGPT notice and its actions.
  return {
    id: `usage-limit-recovery:${runId}`,
    variant: "warning",
    group: "environment",
    icon: <OpenAI aria-hidden="true" />,
    title: resolve(msg("ChatGPT usage limit reached")),
    description: workspaceLimit
      ? resolve(
          msg("You've reached your workspace's limit for using your ChatGPT plan in other apps."),
        )
      : resetDescription,
    actions: (
      <>
        {recoveryActions}
        {workspaceLimit ? (
          <Button size="xs" variant="ghost" onClick={copyAdminRequest}>
            <T>Copy request for admin</T>
          </Button>
        ) : (
          <ChatGptUsageButton size="xs" variant="ghost" />
        )}
      </>
    ),
  };
}

function RecoveryActions({
  threadRef,
  runId,
  resetAt,
  stoppedAt,
  recovery,
  snoozedUntil,
  resumes,
  gaveUp,
  onChange,
}: RecoveryProps & { readonly resumes: boolean; readonly gaveUp: boolean }) {
  const m = useMessages();
  const gt = useGT();
  const [pending, setPending] = useState(false);

  // The server leaves snoozedUntil in place after the timer wakes the thread,
  // so a snooze whose reset has passed is no longer active.
  const resetPassed = useDeadlinePassed(resetAt === null ? null : Date.parse(resetAt));
  const snoozed = limitRecoveryOwnsSnooze({ runId, recovery, snoozedUntil }) && !resetPassed;
  const resetKnown = resetAt !== null && Date.parse(resetAt) > Date.parse(stoppedAt);
  const recoveryAt =
    recovery?.runId === runId ? recovery.resetAt : resetKnown ? resetAt : stoppedAt;
  async function toggleSnooze() {
    if (resetAt === null) return;
    if (!snoozed && Date.parse(resetAt) <= Date.now()) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not snooze chat")),
        description: m(msg("The reset time has passed. Retry the chat manually.")),
      });
      // The deadline timer can lag after a throttled tab or sleep; disable now.
      deadlineStore(Date.parse(resetAt)).refresh();
      return;
    }
    setPending(true);
    try {
      await onChange({ runId, resetAt: recoveryAt, snooze: !snoozed });
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not snooze chat")),
        description: thrownErrorMessage(cause, m) ?? m(msg("An error occurred.")),
      });
    }
    setPending(false);
  }
  return (
    <span className={ACTIONS_CLASS}>
      <LimitWaitActions
        threadRef={threadRef}
        runId={runId}
        resumes={resumes}
        canResumeLater={!gaveUp && resetKnown && !resetPassed}
        onResumes={(enabled) => onChange({ runId, resetAt: recoveryAt, autoResume: enabled })}
      />
      {resetKnown && !resetPassed ? (
        <InlineButton touchTarget="padded" disabled={pending} onClick={() => void toggleSnooze()}>
          {pending ? gt`Saving...` : snoozed ? gt`Wake now` : gt`Snooze until reset`}
        </InlineButton>
      ) : null}
    </span>
  );
}
