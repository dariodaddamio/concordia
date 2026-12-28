import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArchiveIcon, CloudIcon } from "lucide-react";
import { Fragment, useId, useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { useNowMinute } from "../../hooks/useNowMinute";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  cloudAgentGroup,
  cloudAgentIsForgotten,
  refreshCloudAgents,
  useCloudAgents,
  type CloudAgentEntry,
  type CloudAgentGroup,
  type CloudAgentsView,
} from "../../state/cloudAgents";
import { AttentionButton } from "../attention/AttentionButton";
import { PageEmptyState } from "../PageEmptyState";
import { PhoneConnectButton } from "../phoneConnect/PhoneConnectButton";
import { RelativeTime } from "../RelativeTime";
import { CopyTooltip } from "../CopyTooltip";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbAction,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { CloudAgentDetail } from "./CloudAgentDetail";
import { CloudAgentGlyph, cloudAgentWords } from "./cloudAgentPresentation";
import { useArchiveCloudAgent } from "./useArchiveCloudAgent";
import { WorkingChats } from "./WorkingChats";

const ENDED_AT_FIRST = 10;

export interface CloudAgentsSearch {
  readonly agent?: string;
  readonly view?: "archived";
}

/** `owner/name` without the owner, which is the same on nearly every row. */
const repositoryName = (repository: string) => repository.split("/").at(-1) ?? repository;

export function CloudAgentChatLink({
  agent,
  chat,
  children,
}: {
  agent: CloudAgentEntry;
  chat: NonNullable<CloudAgentEntry["startedBy"]>;
  children: ReactNode;
}) {
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId: agent.environmentId, threadId: chat.threadId }}
      className="relative -m-1 inline-flex min-w-0 items-center gap-1 rounded-sm p-1 underline-offset-2 outline-hidden hover:text-foreground hover:underline focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {children}
    </Link>
  );
}

function CloudAgentRow({
  agent,
  selected,
  showAccount,
  onSelect,
}: {
  agent: CloudAgentEntry;
  selected: boolean;
  showAccount: boolean;
  onSelect: () => void;
}) {
  const gt = useGT();
  const title = agent.title || gt`Untitled`;
  const saysId = useId();
  const nowMinute = useNowMinute();
  const archiving = useArchiveCloudAgent(agent);
  const forgotten =
    !agent.archived && cloudAgentIsForgotten(agent, Date.parse(`${nowMinute}:00.000Z`));
  const words = cloudAgentWords(agent);
  // A working agent says what it does; one that waits or stopped, why.
  const says = words || agent.statusDetail;
  const about = [
    agent.repository ? repositoryName(agent.repository) : null,
    // Which chat it belongs to says more than whose account pays; that one is in the details.
    agent.startedBy ? (
      <CloudAgentChatLink agent={agent} chat={agent.startedBy}>
        <span className="truncate">
          <T>
            from <Var>{agent.startedBy.title}</Var>
          </T>
        </span>
      </CloudAgentChatLink>
    ) : showAccount ? (
      <span className="truncate">{agent.account}</span>
    ) : null,
  ].filter((part) => part !== null);
  return (
    <li
      className={cn(
        "relative flex flex-col gap-0.5 rounded-md px-3 py-2.5 has-[button:focus-visible]:ring-1 has-[button:focus-visible]:ring-inset has-[button:focus-visible]:ring-ring",
        selected ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      {/* Its hit area is the whole row, below the link: a button cannot hold a link. */}
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        aria-describedby={says ? saysId : undefined}
        onClick={onSelect}
        className="flex cursor-pointer items-start gap-2.5 text-left outline-hidden after:absolute after:inset-0"
      >
        <span className="flex h-5 items-center">
          <CloudAgentGlyph agent={agent} />
        </span>
        <span
          className={cn("line-clamp-2 min-w-0 text-sm wrap-anywhere", forgotten && "pr-24")}
          dir={textDirection(title)}
        >
          {title}
        </span>
      </button>
      {forgotten ? (
        <div className="absolute top-1.5 right-1.5">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={gt`Archive ${{ title }}`}
            disabled={!archiving.mayAct || archiving.busy}
            onClick={() => void archiving.archive(true)}
          >
            <ArchiveIcon />
            <T>Archive</T>
          </Button>
        </div>
      ) : null}
      {says ? (
        <p
          id={saysId}
          className="line-clamp-2 pl-6.5 text-xs text-muted-foreground wrap-anywhere"
          dir={textDirection(says)}
        >
          {says}
        </p>
      ) : null}
      <div className="flex min-w-0 items-center gap-1.5 pl-6.5 text-2xs text-muted-foreground">
        {about.map((part, index) => (
          <Fragment key={index === 0 ? "first" : "second"}>
            {index > 0 ? <span aria-hidden>·</span> : null}
            <span className={cn("flex", index < about.length - 1 ? "shrink-0" : "min-w-0")}>
              {part}
            </span>
          </Fragment>
        ))}
        <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums">
          <RelativeTime timestamp={(words && agent.latestMessage?.at) || agent.lastActiveAt} />
        </span>
      </div>
    </li>
  );
}

/** What is missing from the list and why, so that a short list never reads as "nothing runs". */
function CloudAgentGaps({ view }: { view: CloudAgentsView }) {
  const gaps: Array<{ key: string; text: ReactNode }> = view.accounts.flatMap(
    ({ environmentId, instanceId, displayName, state }) => {
      const key = `${environmentId}:${instanceId}`;
      if (state === "unreadable") {
        return [
          {
            key,
            text: (
              <T>
                The cloud agents of <Var>{displayName}</Var> could not be read, so they are missing
                here.
              </T>
            ),
          },
        ];
      }
      if (state === "notAllowed") {
        return [
          {
            key,
            text: (
              <T>
                To see the cloud agents of <Var>{displayName}</Var>, turn on its usage access in
                Settings → Accounts & limits.
              </T>
            ),
          },
        ];
      }
      return [];
    },
  );
  if (view.failed) {
    gaps.unshift({
      key: "server",
      text: <T>A Concordia server did not answer, so its cloud agents are missing here.</T>,
    });
  }
  if (gaps.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 px-3 text-xs text-muted-foreground">
      {gaps.map((gap) => (
        <li key={gap.key}>{gap.text}</li>
      ))}
    </ul>
  );
}

/** Stands where the list ends, which is where a person looks for an older one. */
function OlderCloudAgents({ view }: { view: CloudAgentsView }) {
  const truncated = view.accounts.filter((account) => account.truncated);
  if (truncated.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 px-3 text-xs text-muted-foreground">
      {truncated.map(({ environmentId, instanceId, displayName }) => (
        <li key={`${environmentId}:${instanceId}`}>
          <T>
            <Var>{displayName}</Var> has older cloud agents that are only on claude.ai.
          </T>
        </li>
      ))}
    </ul>
  );
}

function CloudAgentSection({
  title,
  hint,
  agents,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  agents: ReadonlyArray<CloudAgentEntry>;
  children: ReactNode;
}) {
  if (agents.length === 0) return null;
  return (
    <section className="flex flex-col gap-0.5">
      <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">{title}</h2>
      {hint ? <p className="px-3 pb-1 text-xs text-muted-foreground">{hint}</p> : null}
      {children}
    </section>
  );
}

export function CloudAgentsPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/cloud-agents" });
  const navigate = useNavigate({ from: "/cloud-agents" });
  const archived = search.view === "archived";
  const view = useCloudAgents(archived);
  const [allShown, setAllShown] = useState<ReadonlySet<CloudAgentGroup>>(new Set());
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const selected = view.agents.find((agent) => agent.id === search.agent) ?? null;
  const selectedTitle = selected?.title || gt`Untitled`;
  const showAccount = view.accounts.length > 1;
  const viewSearch = archived ? { view: "archived" as const } : {};
  const select = (agent: string | null) =>
    void navigate({ search: { ...viewSearch, ...(agent === null ? {} : { agent }) } });

  const inGroup = (group: CloudAgentGroup) =>
    view.agents.filter((agent) => cloudAgentGroup(agent) === group);
  const working = inGroup("working");
  const needsYou = inGroup("needsYou");
  const withChat = inGroup("withChat");
  const rows = (agents: ReadonlyArray<CloudAgentEntry>) => (
    <ul className="flex flex-col gap-0.5">
      {agents.map((agent) => (
        <CloudAgentRow
          key={agent.id}
          agent={agent}
          selected={agent.id === selected?.id}
          showAccount={showAccount}
          onSelect={() => select(agent.id)}
        />
      ))}
    </ul>
  );

  const endedSection = (group: "quiet" | "finished", title: ReactNode, hint?: ReactNode) => {
    const agents = inGroup(group);
    const shown = allShown.has(group) ? agents : agents.slice(0, ENDED_AT_FIRST);
    return (
      <CloudAgentSection title={title} hint={hint} agents={agents}>
        {rows(shown)}
        {shown.length < agents.length ? (
          <Button
            size="sm"
            variant="ghost-muted"
            className="self-start"
            onClick={() => setAllShown(new Set([...allShown, group]))}
          >
            <T>
              Show <Var>{agents.length - shown.length}</Var> more
            </T>
          </Button>
        ) : null}
      </CloudAgentSection>
    );
  };

  const list = view.loading ? (
    <div role="status" aria-label={gt`Loading cloud agents`} className="flex flex-col gap-4 px-3">
      {["a", "b", "c", "d"].map((key) => (
        <div key={key} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      ))}
    </div>
  ) : view.accounts.length === 0 && !view.failed ? (
    <PageEmptyState
      className="py-16"
      icon={<CloudIcon />}
      title={<T>No Claude account to read</T>}
      description={<T>Add a Claude account in Settings to see the agents it runs in the cloud.</T>}
    />
  ) : (
    <>
      <CloudAgentGaps view={view} />
      {view.agents.length === 0 && view.accounts.some((account) => account.state === "read") ? (
        <PageEmptyState
          className="py-16"
          icon={<CloudIcon />}
          title={archived ? <T>Nothing archived</T> : <T>No cloud agents</T>}
          description={
            archived ? (
              <T>Cloud agents that you archive are kept here.</T>
            ) : (
              <T>Agents that Claude runs in the cloud show up here, also those on a schedule.</T>
            )
          }
        />
      ) : null}
      {archived ? (
        rows(view.agents)
      ) : (
        <>
          <CloudAgentSection title={<T>Working</T>} agents={working}>
            {rows(working)}
          </CloudAgentSection>
          <WorkingChats />
          <CloudAgentSection title={<T>Needs you</T>} agents={needsYou}>
            {rows(needsYou)}
          </CloudAgentSection>
          <CloudAgentSection
            title={<T>With their chat</T>}
            hint={<T>The chat that started them takes care of these.</T>}
            agents={withChat}
          >
            {rows(withChat)}
          </CloudAgentSection>
          {endedSection(
            "quiet",
            <T context="cloud agents that do nothing now">Quiet</T>,
            <T>Their last turn ended, and they did not say whether they are done.</T>,
          )}
          {endedSection("finished", <T>Finished</T>)}
        </>
      )}
      <OlderCloudAgents view={view} />
    </>
  );

  return (
    <SidebarInset
      {...workspaceAreaProps("cloud-agents", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container/cloud-agents flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Cloud agents breadcrumb`} className="flex-1">
            {selected ? (
              <>
                <WorkspaceBreadcrumbItem>
                  <WorkspaceBreadcrumbAction
                    render={<Link to="/cloud-agents" search={viewSearch} />}
                  >
                    {/* On a phone the cloud alone names the page, as a project's icon does. */}
                    <CloudIcon aria-hidden className="size-4 sm:hidden" />
                    <span className="max-sm:sr-only">
                      <WorkspaceBreadcrumbText>
                        <T>Cloud agents</T>
                      </WorkspaceBreadcrumbText>
                    </span>
                  </WorkspaceBreadcrumbAction>
                </WorkspaceBreadcrumbItem>
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current className="min-w-10 flex-auto">
                  <SharedTooltipTrigger
                    render={<h1 className="min-w-0" dir={textDirection(selectedTitle)} />}
                    label={
                      <CopyTooltip value={selectedTitle}>
                        <span dir={textDirection(selectedTitle)}>{selectedTitle}</span>
                      </CopyTooltip>
                    }
                  >
                    <WorkspaceBreadcrumbText>{selectedTitle}</WorkspaceBreadcrumbText>
                  </SharedTooltipTrigger>
                </WorkspaceBreadcrumbItem>
              </>
            ) : (
              <WorkspaceBreadcrumbItem current>
                <h1 className="min-w-0">
                  <WorkspaceBreadcrumbText>
                    <T>Cloud agents</T>
                  </WorkspaceBreadcrumbText>
                </h1>
              </WorkspaceBreadcrumbItem>
            )}
          </WorkspaceBreadcrumb>
          <div className="flex items-center sm:gap-2 [-webkit-app-region:no-drag]">
            {/* These two are about the list, and leave with it where only one of the two fits. */}
            <div
              className={cn(
                "items-center sm:gap-2",
                selected ? "hidden @3xl/cloud-agents:flex" : "flex",
              )}
            >
              <ToggleGroup
                aria-label={gt`Which cloud agents to show`}
                size="sm"
                value={[archived ? "archived" : "current"]}
                onValueChange={(next) => {
                  if (next[0] === undefined) return;
                  void navigate({ search: next[0] === "archived" ? { view: "archived" } : {} });
                }}
              >
                <Toggle value="current">
                  <T context="cloud agents that are not archived">Current</T>
                </Toggle>
                <Toggle value="archived">
                  <T context="cloud agents that were archived">Archived</T>
                </Toggle>
              </ToggleGroup>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Refresh cloud agents`}
                onClick={refreshCloudAgents}
                disabled={view.refreshing}
              >
                <RefreshIcon refreshing={view.refreshing} />
              </Button>
            </div>
            <PhoneConnectButton />
            <AttentionButton />
          </div>
        </WorkspacePageHeader>
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-2 py-4",
              selected
                ? "hidden @3xl/cloud-agents:flex @3xl/cloud-agents:max-w-sm @3xl/cloud-agents:border-r"
                : "mx-auto max-w-4xl",
            )}
          >
            {list}
          </div>
          {selected ? (
            <CloudAgentDetail
              key={selected.id}
              agent={selected}
              draft={drafts[selected.id] ?? ""}
              onDraft={(text) => setDrafts((current) => ({ ...current, [selected.id]: text }))}
              onClose={() => select(null)}
            />
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
