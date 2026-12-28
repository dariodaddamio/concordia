import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@concordia/client-runtime/state/runtime";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import type { CloudAgentMessage } from "@concordia/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ExternalLinkIcon,
  FolderInputIcon,
  GitBranchIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import {
  cloudAgentEnvironment,
  refreshCloudAgents,
  useFollowStartedCloudAgent,
  type CloudAgentEntry,
} from "../../state/cloudAgents";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Skeleton } from "../ui/skeleton";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { CloudAgentGlyph, CloudAgentStatusText } from "./cloudAgentPresentation";
import { CloudAgentPictures } from "./CloudAgentPictures";
import { CloudAgentChatLink } from "./CloudAgentsPage";
import { useArchiveCloudAgent } from "./useArchiveCloudAgent";
import { useBringCloudAgentHere } from "./useBringCloudAgentHere";

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-w-0 items-center gap-1 underline-offset-2 hover:text-foreground hover:underline"
    >
      {children}
    </a>
  );
}

/** Remote text: web links open outside the app, and nothing in it loads by itself. */
function Message({ message, agent }: { message: CloudAgentMessage; agent: CloudAgentEntry }) {
  return (
    <article className="flex flex-col gap-1">
      <p className="flex items-baseline gap-1.5 text-2xs text-muted-foreground">
        <span>
          {message.author === "user" ? (
            <T context="author of a message">You</T>
          ) : (
            <T context="author of a message">Agent</T>
          )}
        </span>
        <span className="tabular-nums">
          <RelativeTime timestamp={message.at} />
        </span>
      </p>
      <div className={message.author === "user" ? "rounded-lg bg-secondary px-3 py-2" : undefined}>
        <ChatMarkdown
          text={message.text}
          cwd={undefined}
          environmentId={agent.environmentId}
          externalLinksOnly
          loadInlineMedia={false}
          parseRawHtml={false}
        />
      </div>
    </article>
  );
}

export function CloudAgentDetail({
  agent,
  draft,
  onDraft,
  onClose,
}: {
  agent: CloudAgentEntry;
  draft: string;
  onDraft: (text: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const target = { instanceId: agent.instanceId, agentId: agent.id };
  const conversation = useEnvironmentQuery(
    cloudAgentEnvironment.conversation({ environmentId: agent.environmentId, input: target }),
  );
  const send = useAtomCommand(cloudAgentEnvironment.send, { reportFailure: false });
  const archiving = useArchiveCloudAgent(agent);
  const bringing = useBringCloudAgentHere(agent);
  const mayAct = useAtomValue(cloudAgentEnvironment.send.permissionAtom(agent.environmentId));
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [showTask, setShowTask] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const [showPictures, setShowPictures] = useState(false);

  const title = agent.title || gt`Untitled`;
  const messages = conversation.data?.messages ?? [];
  const lastAnswer = messages.findLastIndex((message) => message.author === "agent");
  useFollowStartedCloudAgent(agent, lastAnswer !== -1, conversation.refresh);
  // The last answer and what was written after it; the rest is a click away.
  const shownFrom = lastAnswer === -1 ? 0 : lastAnswer;
  const earlier = messages.slice(0, shownFrom);
  const latest = messages.slice(shownFrom);
  const arrived = sent !== null && messages.some((message) => message.text === sent);

  const submit = async () => {
    const text = draft.trim();
    if (text === "" || busy) return;
    setBusy(true);
    const result = await send({ environmentId: agent.environmentId, input: { ...target, text } });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Message not sent`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`The server refused it.`,
      });
      return;
    }
    onDraft("");
    setSent(text);
    conversation.refresh();
    refreshCloudAgents();
  };

  return (
    <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex flex-col gap-2 border-b px-5 py-4">
        <div className="flex items-start gap-2">
          <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <CloudAgentGlyph agent={agent} />
              <CloudAgentStatusText agent={agent} />
            </span>
            {agent.repository ? <span>{agent.repository}</span> : null}
            {agent.repository && agent.branch ? (
              <ExternalLink
                href={`https://github.com/${agent.repository}/tree/${agent.branch.split("/").map(encodeURIComponent).join("/")}`}
              >
                <GitBranchIcon aria-hidden className="size-3 shrink-0" />
                <span className="truncate font-mono">{agent.branch}</span>
              </ExternalLink>
            ) : null}
            {conversation.data?.pullRequestUrls.map((url) => (
              <ExternalLink key={url} href={url}>
                <PullRequestGlyph.pullRequest aria-hidden className="size-3 shrink-0" />
                {url.replace(/^.*\/([^/]+)\/pull\/(\d+)$/, "$1 #$2")}
              </ExternalLink>
            ))}
            {agent.startedBy ? (
              <CloudAgentChatLink agent={agent} chat={agent.startedBy}>
                <span className="truncate">
                  <T>
                    Started by <Var>{agent.startedBy.title}</Var>
                  </T>
                </span>
              </CloudAgentChatLink>
            ) : null}
            <span>
              <T>
                Account: <Var>{agent.account}</Var>
              </T>
            </span>
            <span>
              <T>
                Started{" "}
                <Var>
                  <RelativeTime timestamp={agent.createdAt} />
                </Var>
              </T>
            </span>
          </div>
          <Button
            size="icon-sm"
            variant="ghost"
            className="hidden @3xl/cloud-agents:inline-flex"
            aria-label={gt`Close`}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </div>
        {agent.statusDetail ? (
          <p className="text-sm text-muted-foreground wrap-anywhere">{agent.statusDetail}</p>
        ) : null}
        <div className="-mx-2 flex flex-wrap gap-1">
          {agent.startedBy ? (
            <Button
              size="sm"
              variant="ghost-muted"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={{
                    environmentId: agent.environmentId,
                    threadId: agent.startedBy.threadId,
                  }}
                />
              }
            >
              <MessageSquareIcon />
              <T>Open chat</T>
            </Button>
          ) : null}
          {bringing.offered ? (
            <Button
              size="sm"
              variant="ghost-muted"
              disabled={bringing.busy}
              onClick={() => void bringing.bring()}
            >
              <FolderInputIcon />
              {bringing.busy ? <T>Bringing it here…</T> : <T>Bring it here</T>}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost-muted"
            render={<a href={agent.url} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLinkIcon />
            <T>Open on claude.ai</T>
          </Button>
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={!archiving.mayAct || archiving.busy}
            onClick={() =>
              void archiving.archive(!agent.archived).then((done) => done && onClose())
            }
          >
            {agent.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
            {agent.archived ? <T>Bring back</T> : <T>Archive</T>}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
        {conversation.data === null ? (
          agent.status === "starting" ? (
            <p role="status" className="text-sm text-muted-foreground">
              <T>It starts now. What it writes shows up here.</T>
            </p>
          ) : conversation.error && !conversation.isPending ? (
            <div className="flex flex-col items-start gap-2 text-sm">
              <p>{conversation.error}</p>
              <Button size="sm" variant="outline" onClick={conversation.refresh}>
                <T>Try again</T>
              </Button>
            </div>
          ) : (
            <div
              role="status"
              aria-label={gt`Loading its messages`}
              className="flex flex-col gap-2"
            >
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          )
        ) : (
          <>
            {conversation.data.task ? (
              <div className="flex flex-col gap-2">
                <CollapsibleSectionHeader
                  expanded={showTask}
                  onClick={() => setShowTask(!showTask)}
                >
                  <T>What it was asked to do</T>
                </CollapsibleSectionHeader>
                {showTask ? <Message message={conversation.data.task} agent={agent} /> : null}
              </div>
            ) : null}
            {earlier.length > 0 ? (
              <div className="flex flex-col gap-4">
                <CollapsibleSectionHeader
                  expanded={showEarlier}
                  onClick={() => setShowEarlier(!showEarlier)}
                >
                  <T>Earlier messages</T>
                </CollapsibleSectionHeader>
                {showEarlier && conversation.data.truncated ? (
                  <p className="text-xs text-muted-foreground">
                    <T>Only the newest are here. The whole conversation is on claude.ai.</T>
                  </p>
                ) : null}
                {showEarlier
                  ? earlier.map((message) => (
                      <Message key={message.id} message={message} agent={agent} />
                    ))
                  : null}
              </div>
            ) : null}
            {conversation.data.pictureCount ? (
              <div className="flex flex-col gap-2">
                <CollapsibleSectionHeader
                  expanded={showPictures}
                  onClick={() => setShowPictures(!showPictures)}
                >
                  <T>
                    Pictures it took or opened: <Var>{conversation.data.pictureCount}</Var>
                  </T>
                </CollapsibleSectionHeader>
                {showPictures ? <CloudAgentPictures agent={agent} /> : null}
              </div>
            ) : null}
            {latest.map((message) => (
              <Message key={message.id} message={message} agent={agent} />
            ))}
            {messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>It has not written anything yet.</T>
              </p>
            ) : null}
          </>
        )}
        {sent !== null && !arrived ? (
          <p role="status" className="text-xs text-muted-foreground">
            <T>Sent. It reads your message after its current step.</T>
          </p>
        ) : null}
      </div>

      <footer className="flex flex-col gap-2 border-t px-5 py-3">
        {agent.archived ? (
          <p className="text-xs text-muted-foreground">
            <T>An archived cloud agent takes no messages. Bring it back to write to it.</T>
          </p>
        ) : (
          <div className="flex items-end gap-2">
            <Textarea
              aria-label={gt`Message to this cloud agent`}
              placeholder={gt`Write to this agent`}
              rows={1}
              value={draft}
              disabled={!mayAct || busy}
              onChange={(event) => onDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                void submit();
              }}
            />
            <Button
              variant="outline"
              disabled={!mayAct || busy || draft.trim() === ""}
              onClick={() => void submit()}
            >
              {busy ? <T>Sending…</T> : <T>Send</T>}
            </Button>
          </div>
        )}
      </footer>
    </section>
  );
}
