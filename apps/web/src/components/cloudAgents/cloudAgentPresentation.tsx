import { T, useGT, useMessages, Var } from "gt-react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  CirclePauseIcon,
  ClockIcon,
} from "lucide-react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatDayAwareTimestamp } from "~/timestampFormat";

import { cloudAgentGroup, type CloudAgentEntry } from "../../state/cloudAgents";
import { firstPlainLine } from "../../lib/firstPlainLine";
import { Spinner } from "../ui/spinner";

export function CloudAgentGlyph({ agent }: { agent: CloudAgentEntry }) {
  const gt = useGT();
  const needsYou = cloudAgentGroup(agent) === "needsYou";
  switch (agent.status) {
    case "working":
      return (
        <span className="inline-flex shrink-0 text-primary">
          <Spinner aria-label={gt`Working`} size="md" />
        </span>
      );
    case "starting":
      return (
        <CircleDashedIcon
          role="img"
          aria-label={gt`Waiting to start`}
          className="size-4 shrink-0 text-muted-foreground"
        />
      );
    case "needsInput":
      return (
        <CircleHelpIcon
          role="img"
          aria-label={needsYou ? gt`Waits for your answer` : gt`Waits for its chat`}
          className={cn("size-4 shrink-0", needsYou ? "text-warning" : "text-muted-foreground")}
        />
      );
    case "failed":
      return (
        <CircleAlertIcon
          role="img"
          aria-label={gt`Stopped by a problem`}
          className={cn("size-4 shrink-0", needsYou ? "text-destructive" : "text-muted-foreground")}
        />
      );
    case "idle": {
      const [Icon, label] =
        agent.turnEnd === "waiting"
          ? [ClockIcon, gt`Waits, then goes on by itself`]
          : agent.turnEnd === "done"
            ? [CircleCheckIcon, gt`Finished`]
            : [CirclePauseIcon, gt({ context: "a cloud agent that does nothing now" })`Quiet`];
      return (
        <Icon role="img" aria-label={label} className="size-4 shrink-0 text-muted-foreground" />
      );
    }
    default:
      return (
        <CircleDashedIcon
          role="img"
          aria-label={gt`State unknown`}
          className="size-4 shrink-0 text-muted-foreground"
        />
      );
  }
}

export function CloudAgentStatusText({ agent }: { agent: CloudAgentEntry }) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  switch (agent.status) {
    case "working":
      return <T>Working</T>;
    case "starting":
      return <T>Waiting to start</T>;
    case "needsInput":
      return cloudAgentGroup(agent) === "needsYou" ? (
        <T>Waits for your answer</T>
      ) : (
        <T>Waits for its chat</T>
      );
    case "failed":
      return <T>Stopped by a problem</T>;
    case "idle": {
      if (agent.turnEnd === "waiting") return <T>Waits, then goes on by itself</T>;
      if (agent.turnEnd === "done") return <T>Finished</T>;
      const time = formatDayAwareTimestamp(
        agent.lastActiveAt,
        timestampFormat,
        undefined,
        undefined,
        m,
      );
      return (
        <T>
          Quiet since <Var>{time}</Var>
        </T>
      );
    }
    default:
      return <T>State unknown</T>;
  }
}

/** The first line of what it wrote last, or nothing where that is not known. */
export const cloudAgentWords = (agent: Pick<CloudAgentEntry, "latestMessage">) =>
  agent.latestMessage ? firstPlainLine(agent.latestMessage.text) : "";
