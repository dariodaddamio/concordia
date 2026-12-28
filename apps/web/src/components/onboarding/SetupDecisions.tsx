import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@concordia/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerSettingsPatch,
  withProviderUsageAccess,
} from "@concordia/contracts";
import {
  AT_LIMIT_SETTINGS,
  type AtLimitChoice,
  atLimitChoice,
  atLimitDecided,
} from "@concordia/shared/accountSwitch";
import { msg, T, useGT, useMessages } from "gt-react";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { APP_BASE_NAME } from "../../branding";
import {
  updateClientSettings,
  usePersistEnvironmentProviderInstanceMutation,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import {
  type CommandMode,
  commandModes,
  type SetupStep,
  usageAgents,
} from "../../onboarding/setupDecisions.logic";
import type { SetupProgress } from "../../onboarding/welcomeState";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { type NotificationProblem, prepareNotificationMode } from "../../threadNotifications";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { AtLimitChoices } from "../settings/AtLimitQuestion";
import { NotificationTest } from "../settings/NotificationTest";
import { WhyWeAsk } from "../settings/WhyWeAsk";
import { Button } from "../ui/button";
import { RadioCard, RadioGroup } from "../ui/radio-group";
import { toastManager } from "../ui/toast";

const COMMAND_COPY: Readonly<
  Record<CommandMode, { readonly title: string; readonly line: string }>
> = {
  "full-access": {
    title: msg("Just do it"),
    line: msg("Agents run commands and change files without asking. Best with your work in Git."),
  },
  auto: {
    title: msg("Ask if risky"),
    line: msg(
      "The agent's own review approves routine work. Agents without such a review ask about everything.",
    ),
  },
  "approval-required": {
    title: msg("Always ask"),
    line: msg("Agents ask before they run commands or change files."),
  },
};

const SETUP_ALERT_PROBLEMS: Readonly<Record<NotificationProblem, string>> = {
  unsupported: msg("This browser cannot show notifications. Choose No alerts to go on."),
  unavailable: msg("This browser cannot show notifications. Choose No alerts to go on."),
  denied: msg(
    "Notifications are blocked. Allow them in your browser or system settings, or choose No alerts to go on.",
  ),
};

interface Answers {
  readonly commands: CommandMode;
  readonly limit: AtLimitChoice;
  readonly alerts: "notifications-and-sound" | "notifications" | "off";
  readonly time: "yes" | "no";
  readonly usage: "yes" | "no";
}

/** Runs once when a step appears, so the arrow keys work at once. */
const focusChosen = (group: HTMLDivElement | null) =>
  group?.querySelector<HTMLElement>("[role=radio][data-checked]")?.focus();

/** The decisions between the Welcome page and the first chat, one on each step. */
export function SetupDecisions({
  environmentId,
  progress: { steps, open },
  onProgress,
  onLeave,
  onStart,
  busy,
}: {
  readonly environmentId: EnvironmentId;
  readonly progress: SetupProgress;
  readonly onProgress: (progress: SetupProgress) => void;
  /** Back from the first step. */
  readonly onLeave: () => void;
  readonly onStart: () => void;
  readonly busy: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const headingId = useId();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const modes = commandModes(config?.managedPolicy);
  const [chosen, setChosen] = useState<Partial<Answers>>({});
  const savedMode = config?.settings.defaultRuntimeMode;
  const answers: Answers = {
    commands: modes.find((mode) => mode === savedMode) ?? modes[0] ?? "approval-required",
    // What an earlier visit saved stays selected, so Enter does not undo it.
    limit:
      config !== null && atLimitDecided(config.settings)
        ? atLimitChoice(config.settings)
        : "next-account",
    alerts: "notifications-and-sound",
    time: "yes",
    usage: "yes",
    ...chosen,
  };
  const [saving, setSaving] = useState(false);
  const [alertProblem, setAlertProblem] = useState<NotificationProblem | null>(null);
  const allowedHere = useRef<ReadonlyArray<ProviderInstanceId>>([]);
  const step = steps[open];
  const last = open === steps.length - 1;
  const disabled = saving || busy || config === null;

  const saveSettings = (patch: ServerSettingsPatch) =>
    new Promise<boolean>((resolve) =>
      updateSettings(patch, { onSaved: () => resolve(true), onFailed: () => resolve(false) }),
    );
  const saveUsage = async (answer: Answers["usage"]) => {
    const now = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (now === null) return false;
    // After Back, a no takes away only what the yes before it gave.
    const agents =
      answer === "yes"
        ? usageAgents(now.settings, now.providers)
        : now.providers.filter(({ instanceId }) => allowedHere.current.includes(instanceId));
    const results = await Promise.all(
      agents.map(({ instanceId, driver }) => {
        const instance = now.settings.providerInstances[instanceId];
        const { usageAccess: _allowed, ...unanswered } = instance ?? { driver };
        return persistProviderInstance({
          operation: "upsert",
          instanceId,
          instance:
            answer === "yes" ? withProviderUsageAccess(instance, driver, "allowed") : unanswered,
        });
      }),
    );
    allowedHere.current =
      answer === "yes"
        ? [...allowedHere.current, ...agents.map(({ instanceId }) => instanceId)]
        : [];
    if (results.every((result) => result._tag === "Success")) return true;
    if (results.some((result) => result._tag === "Failure" && !isAtomCommandInterrupted(result))) {
      toastManager.add({ type: "error", title: gt`Could not save usage access` });
    }
    return false;
  };
  const save = async (current: SetupStep) => {
    switch (current) {
      case "commands":
        return saveSettings({ defaultRuntimeMode: answers.commands });
      case "limit":
        return saveSettings(AT_LIMIT_SETTINGS[answers.limit]);
      case "alerts": {
        const problem = await prepareNotificationMode(answers.alerts);
        setAlertProblem(problem);
        if (problem !== null) return false;
        await updateClientSettings({ notificationMode: answers.alerts });
        return true;
      }
      case "time":
        return saveSettings({ tellAgentsTime: answers.time === "yes" });
      case "usage":
        return saveUsage(answers.usage);
    }
  };
  const next = async () => {
    if (disabled || step === undefined) return;
    setSaving(true);
    const saved = await save(step);
    setSaving(false);
    if (!saved) return;
    if (last) onStart();
    else onProgress({ steps, open: open + 1 });
  };
  const back = () => {
    if (saving || busy) return;
    if (open === 0) onLeave();
    else onProgress({ steps, open: open - 1 });
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      if (!event.defaultPrevented) back();
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (event.key === "Enter") {
      // A held Enter would confirm steps nobody has read. Buttons and links do their own thing.
      if (event.repeat || target?.closest("button:not([role=radio]), a") != null) return;
      event.preventDefault();
      void next();
      return;
    }
    if (!/^[1-9]$/.test(event.key)) return;
    const answers = document.querySelectorAll<HTMLElement>("[data-setup-decision] [role=radio]");
    answers[Number(event.key) - 1]?.click();
  });
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- listens for the keys anywhere on the page, also with nothing focused
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (step === undefined) return null;
  const group = {
    ref: focusChosen,
    "aria-labelledby": headingId,
    disabled,
  };
  const views: Record<SetupStep, { readonly title: string; readonly body: ReactNode }> = {
    commands: {
      title: gt`When an agent wants to run a command`,
      body: (
        <RadioGroup
          {...group}
          value={answers.commands}
          onValueChange={(value) => setChosen({ ...chosen, commands: value as CommandMode })}
        >
          {modes.map((mode) => (
            <RadioCard
              key={mode}
              value={mode}
              size="lg"
              title={m(COMMAND_COPY[mode].title)}
              detail={m(runtimeModeConfig[mode].label)}
              description={m(COMMAND_COPY[mode].line)}
            />
          ))}
        </RadioGroup>
      ),
    },
    limit: {
      title: gt`When an account reaches its limit`,
      body: (
        <AtLimitChoices
          {...group}
          environmentId={environmentId}
          size="lg"
          value={answers.limit}
          onValueChange={(limit) => setChosen({ ...chosen, limit })}
        />
      ),
    },
    alerts: {
      title: gt`When a chat is done or needs you`,
      body: (
        <>
          <RadioGroup
            {...group}
            value={answers.alerts}
            onValueChange={(value) => {
              setAlertProblem(null);
              setChosen({ ...chosen, alerts: value as Answers["alerts"] });
            }}
          >
            <RadioCard
              value="notifications-and-sound"
              size="lg"
              title={gt`Notification with sound`}
              description={gt`Your system shows a notification, and a short sound plays.`}
            />
            <RadioCard
              value="notifications"
              size="lg"
              title={gt`Notification without sound`}
              description={gt`Your system shows a notification.`}
            />
            <RadioCard
              value="off"
              size="lg"
              title={gt`No alerts`}
              description={gt`You see it when you look at Concordia.`}
            />
          </RadioGroup>
          <NotificationTest mode={answers.alerts} />
          {alertProblem === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
              {m(SETUP_ALERT_PROBLEMS[alertProblem])}
            </p>
          )}
        </>
      ),
    },
    time: {
      title: gt`Tell agents the time`,
      body: (
        <RadioGroup
          {...group}
          value={answers.time}
          onValueChange={(value) => setChosen({ ...chosen, time: value as Answers["time"] })}
        >
          <RadioCard
            value="yes"
            size="lg"
            title={gt({ context: "answer to a question" })`Yes`}
            description={gt`Each message carries the time it was sent and how long the chat was quiet, so an agent knows when you were away.`}
          />
          <RadioCard
            value="no"
            size="lg"
            title={gt({ context: "answer to a question" })`No`}
            description={gt`Agents only know the time when they look it up.`}
          />
        </RadioGroup>
      ),
    },
    usage: {
      title: gt`Show how much of your limits is used`,
      body: (
        <RadioGroup
          {...group}
          value={answers.usage}
          onValueChange={(value) => setChosen({ ...chosen, usage: value as Answers["usage"] })}
        >
          <RadioCard
            value="yes"
            size="lg"
            title={gt({ context: "answer to a question" })`Yes`}
            description={gt`The Usage page shows your limits and what you used, and you get the list of your cloud agents.`}
          />
          <RadioCard
            value="no"
            size="lg"
            title={gt({ context: "answer to a question" })`No`}
            description={gt`The Usage page shows nothing until you allow it, and there is no list of cloud agents. The bar in a chat still shows for Claude and Codex.`}
          />
        </RadioGroup>
      ),
    },
  };
  const { title, body } = views[step];
  return (
    <div
      data-setup-decision={step}
      className="mx-auto flex min-h-full w-full max-w-xl flex-col px-6 pt-8 sm:pt-16"
    >
      <img className="-ml-[3px] size-10" src="/concordia.png" alt={APP_BASE_NAME} />
      <p className="mt-6 text-sm text-muted-foreground tabular-nums">
        {gt`${{ step: open + 1 }} of ${{ count: steps.length }}`}
      </p>
      <h1
        id={headingId}
        className="mt-1 text-2xl font-semibold tracking-tight text-pretty text-foreground"
      >
        {title}
      </h1>
      <div key={step} className="mt-6 flex flex-col gap-4">
        {body}
        <WhyWeAsk question={step} />
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        <T>You can change this later in the settings.</T>
      </p>
      <div className="sticky bottom-0 mt-6 flex items-center justify-between gap-3 bg-background pt-4 pb-6">
        <Button variant="outline" disabled={saving || busy} onClick={back}>
          <T context="verb, goes to the previous step">Back</T>
        </Button>
        <Button disabled={disabled} onClick={() => void next()}>
          {busy
            ? gt`Starting…`
            : last
              ? gt({ context: "verb, finishes setup" })`Start`
              : gt({ context: "verb, goes to the next step" })`Next`}
        </Button>
      </div>
    </div>
  );
}
