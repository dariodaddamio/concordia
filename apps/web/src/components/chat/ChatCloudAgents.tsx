import type { ScopedThreadRef } from "@concordia/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useId } from "react";

import { textDirection } from "~/textDirection";
import { useOpenChatCloudAgents, type CloudAgentEntry } from "../../state/cloudAgents";
import {
  CloudAgentGlyph,
  CloudAgentStatusText,
  cloudAgentWords,
} from "../cloudAgents/cloudAgentPresentation";
import { RelativeTime } from "../RelativeTime";

function ChatCloudAgentRow({ agent }: { readonly agent: CloudAgentEntry }) {
  const gt = useGT();
  const aboutId = useId();
  const title = agent.title || gt`Untitled`;
  const words = cloudAgentWords(agent) || agent.statusDetail;
  return (
    <li>
      <Link
        to="/cloud-agents"
        search={{ agent: agent.id }}
        aria-describedby={aboutId}
        className="flex items-start gap-2 rounded-md px-1.5 py-1.5 text-xs outline-hidden hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden className="flex h-4 items-center [&_svg]:size-3.5">
          <CloudAgentGlyph agent={agent} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-foreground wrap-anywhere" dir={textDirection(title)}>
            {title}
          </span>
          <span id={aboutId} className="line-clamp-2 text-muted-foreground wrap-anywhere">
            <CloudAgentStatusText agent={agent} />
            {words ? (
              <>
                {" · "}
                <span dir={textDirection(words)}>{words}</span>
              </>
            ) : null}
          </span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">
          <RelativeTime timestamp={agent.latestMessage?.at ?? agent.lastActiveAt} />
        </span>
      </Link>
    </li>
  );
}

/** Cloud agents that a chat started, for its opened background work. */
export function ChatCloudAgents({
  chat,
  agents,
  shown,
}: {
  readonly chat: ScopedThreadRef;
  /** All of the chat's, so that every list of them shares one read. */
  readonly agents: ReadonlyArray<CloudAgentEntry>;
  readonly shown: ReadonlySet<string>;
}) {
  const gt = useGT();
  const current = useOpenChatCloudAgents(chat, agents).filter(({ id }) => shown.has(id));
  return (
    <ul aria-label={gt`Cloud agents`} className="flex flex-col ps-4">
      {current.map((agent) => (
        <ChatCloudAgentRow key={agent.id} agent={agent} />
      ))}
    </ul>
  );
}
