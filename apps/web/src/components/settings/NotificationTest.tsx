import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  hasDesktopNotifications,
  NOTIFICATION_PROBLEMS,
  type NotificationProblem,
  tryNotificationMode,
} from "../../threadNotifications";
import type { ClientSettings } from "@concordia/contracts/settings";
import { Button } from "../ui/button";

/** Shows and plays the chosen alert at once, and says where to look when nothing came. */
export function NotificationTest({ mode }: { readonly mode: ClientSettings["notificationMode"] }) {
  const gt = useGT();
  const m = useMessages();
  const [tried, setTried] = useState<{
    readonly mode: typeof mode;
    readonly problem: NotificationProblem | null;
  } | null>(null);
  const outcome = tried?.mode === mode ? tried : null;
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button
        size="sm"
        variant="outline"
        disabled={mode === "off"}
        onClick={async () => {
          const problem = await tryNotificationMode(mode, {
            title: gt`Chat completed`,
            body: gt`This is how Concordia tells you.`,
          });
          setTried({ mode, problem });
        }}
      >
        <T context="verb, shows a sample notification">Try it</T>
      </Button>
      <p role="status" className="min-w-0 flex-1 text-xs text-pretty text-muted-foreground">
        {outcome === null
          ? null
          : outcome.problem !== null
            ? m(NOTIFICATION_PROBLEMS[outcome.problem])
            : hasDesktopNotifications(mode)
              ? gt`Sent. If you saw nothing, turn off Do not disturb and allow Concordia in your system's notification settings.`
              : gt`Played. If you heard nothing, check the volume.`}
      </p>
    </div>
  );
}
