import type { ServerProvider } from "@concordia/contracts";
import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

/** An account that was added but not confirmed: it can be finished or dropped, nothing else yet. */
export function UnfinishedAccountRow({
  provider,
  onContinue,
  onRemove,
}: {
  readonly provider: ServerProvider | undefined;
  readonly onContinue: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      title={gt`Account`}
      description={
        provider?.auth.status === "authenticated"
          ? gt`Signed in. Confirm that it is the right account.`
          : gt`Not signed in`
      }
      control={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={onRemove}>
            <T>Remove</T>
          </Button>
          <Button size="sm" onClick={onContinue}>
            <T>Continue</T>
          </Button>
        </div>
      }
    />
  );
}

export function AddAccountRow({
  label,
  onAdd,
}: {
  readonly label: string;
  readonly onAdd: () => void;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      title={gt`Another ${{ provider: label }} account`}
      description={gt`Sign in to one more account. This one stays as it is.`}
      control={
        <Button size="sm" variant="outline" onClick={onAdd}>
          <PlusIcon />
          <T>Add account</T>
        </Button>
      }
    />
  );
}
