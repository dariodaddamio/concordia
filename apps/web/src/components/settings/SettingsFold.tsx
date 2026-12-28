import { useGT, useMessages } from "gt-react";
import type { ComponentProps, ReactNode } from "react";

import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsSection } from "./settingsLayout";
import { SETTINGS_FOLDS, settingsFoldTargetIds, type SettingsFoldId } from "./settingsSearch";

type FoldProps = Omit<
  ComponentProps<typeof FoldedSettingsSection>,
  "id" | "title" | "targetIds" | "headerPlacement"
> & { readonly fold: SettingsFoldId };

/** A closed part of a page, which a jump to any setting inside it opens. */
export function SettingsFold({ fold, ...props }: FoldProps) {
  const m = useMessages();
  return (
    <FoldedSettingsSection
      {...props}
      id={fold}
      title={m(SETTINGS_FOLDS[fold].title)}
      targetIds={settingsFoldTargetIds(fold)}
    />
  );
}

/** Several settings of one kind as one row that opens to each of them. */
export function SettingsMergedRow({ fold, ...props }: Omit<FoldProps, "content">) {
  const m = useMessages();
  return (
    <FoldedSettingsSection
      {...props}
      headerPlacement="row"
      id={fold}
      title={m(SETTINGS_FOLDS[fold].title)}
      targetIds={settingsFoldTargetIds(fold)}
    />
  );
}

/** Ends a page with its closed parts. */
export function SettingsMore({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <SettingsSection title={gt({ context: "heading above more settings" })`More`} variant="plain">
      <div className="flex flex-col gap-2">{children}</div>
    </SettingsSection>
  );
}
