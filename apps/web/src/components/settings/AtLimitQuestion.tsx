import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@concordia/contracts";
import { AT_LIMIT_SETTINGS, type AtLimitChoice } from "@concordia/shared/accountSwitch";
import { msg, T, useGT, useMessages } from "gt-react";
import { type ComponentProps, useState } from "react";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { RadioCard, RadioGroup } from "../ui/radio-group";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";
import { atLimitChoicesOn, atLimitQuestionOpen } from "./atLimitQuestion.logic";
import { WhyWeAsk } from "./WhyWeAsk";

const AT_LIMIT_COPY: Readonly<
  Record<AtLimitChoice, { readonly title: string; readonly line: string }>
> = {
  "next-account": {
    title: msg("Continue with my next account"),
    line: msg(
      "Nothing stops. With two accounts at the same company, its terms may not allow this.",
    ),
  },
  "other-provider": {
    title: msg("Only with another provider"),
    line: msg(
      "Claude continues with Codex, and Codex with Claude. Never with a second account at the same company.",
    ),
  },
  wait: {
    title: msg("Wait for the reset"),
    line: msg("The chat continues by itself afterwards."),
  },
};

/** The choices at a limit, in the same words wherever they are offered. */
export function AtLimitChoices({
  environmentId,
  size = "default",
  ...props
}: {
  readonly environmentId: EnvironmentId;
  readonly value: AtLimitChoice;
  readonly onValueChange: (choice: AtLimitChoice) => void;
  readonly size?: "default" | "lg";
} & Pick<
  ComponentProps<typeof RadioGroup>,
  "aria-label" | "aria-labelledby" | "disabled" | "ref"
>) {
  const m = useMessages();
  const { onValueChange, ...group } = props;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  return (
    <RadioGroup {...group} onValueChange={(value) => onValueChange(value as AtLimitChoice)}>
      {atLimitChoicesOn(config).map((choice) => (
        <RadioCard
          key={choice}
          value={choice}
          size={size}
          title={m(AT_LIMIT_COPY[choice].title)}
          description={m(AT_LIMIT_COPY[choice].line)}
        />
      ))}
    </RadioGroup>
  );
}

/** Whether the question is still open for this computer. */
export const useAtLimitQuestionOpen = (environmentId: EnvironmentId): boolean =>
  useAtomValue(serverEnvironment.configValueAtom(environmentId), atLimitQuestionOpen);

/** The question on its own, inside a dialog that a person opened. Closing it answers nothing. */
function AtLimitQuestion({
  environmentId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const [choice, setChoice] = useState<AtLimitChoice>("next-account");
  const [saving, setSaving] = useState(false);
  return (
    <>
      <WizardHeader
        title={gt`When an account reaches its limit`}
        description={gt`You can change this in the settings.`}
      />
      <WizardPanel>
        <div className="flex flex-col gap-4">
          <AtLimitChoices
            environmentId={environmentId}
            aria-label={gt`When an account reaches its limit`}
            value={choice}
            disabled={saving}
            onValueChange={setChoice}
          />
          <WhyWeAsk question="limit" />
        </div>
      </WizardPanel>
      <WizardFooter>
        <Button variant="outline" size="sm" disabled={saving} onClick={onClose}>
          <T>Not now</T>
        </Button>
        <Button
          size="sm"
          disabled={saving}
          onClick={() => {
            setSaving(true);
            updateSettings(AT_LIMIT_SETTINGS[choice], {
              onSaved: onClose,
              onFailed: () => setSaving(false),
            });
          }}
        >
          <T>Save</T>
        </Button>
      </WizardFooter>
    </>
  );
}

export function AtLimitQuestionDialog({
  environmentId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <WizardPopup placement="top">
        <AtLimitQuestion environmentId={environmentId} onClose={onClose} />
      </WizardPopup>
    </Dialog>
  );
}
