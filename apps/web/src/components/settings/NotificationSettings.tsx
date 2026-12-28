import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  NOTIFICATION_MODE_LABELS,
  NOTIFICATION_PROBLEMS,
  type NotificationProblem,
  prepareNotificationMode,
} from "../../threadNotifications";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { NotificationTest } from "./NotificationTest";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const [problem, setProblem] = useState<NotificationProblem | null>(null);
  const [requesting, setRequesting] = useState(false);

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        problem !== null
          ? m(NOTIFICATION_PROBLEMS[problem])
          : gt`System alerts when a chat finishes, fails, or needs input or approval. Applies to this device while Concordia is open.`
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            setProblem(null);
            setRequesting(true);
            const found = await prepareNotificationMode(value);
            setRequesting(false);
            if (found !== null) {
              setProblem(found);
              return;
            }
            updateSettings({ notificationMode: value });
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Chat notifications`}>
            <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
              <SelectItem key={value} hideIndicator value={value}>
                {m(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    >
      {mode === "off" ? null : (
        <div className="pt-2 pb-3">
          <NotificationTest mode={mode} />
        </div>
      )}
    </SettingsRow>
  );
}
