import {
  isProviderSkillUserInvocable,
  dedupeProviderSkillsByName,
} from "@concordia/client-runtime/providerSkills";
import type { ContextWindowSnapshot } from "@concordia/client-runtime/state/context-window";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import type {
  DesktopUpdateState,
  EnvironmentId,
  ScopedThreadRef,
  ServerProvider,
  ServerProviderSkill,
  UsageLimitSourceSnapshots,
} from "@concordia/contracts";
import { formatProviderSkillDisplayName } from "@concordia/shared/inlineSkills";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { APP_VERSION } from "../../branding";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useEnvironment } from "../../state/environments";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { environmentSession } from "../../state/session";
import { useManagedPolicy } from "../../state/managedPolicy";
import { searchProviderSkills } from "../../providerSkillSearch";
import {
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "../../versionSkew";
import { useAtomValue } from "@effect/atom-react";
import { managedUpdatesDenial } from "@concordia/client-runtime/contract-labels";
import { crossesReleaseTrack } from "@concordia/shared/cliRelease";
import {
  canCheckForUpdate,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateDisabledReason,
  manualUpdateGuidance,
  resolveDesktopUpdateButtonAction,
} from "../desktopUpdate.logic";
import { canUpdateServer, useServerUpdate } from "../ServerUpdateAction";
import { getProviderSummary, getProviderVersionLabel } from "../settings/providerStatus";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { downloadLocalUpdate, installLocalUpdate } from "../sidebar/SidebarUpdatePill";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { isSameUpdate, resolveUpdateOffer, type UpdateOffer } from "./commandUpdate.logic";
import { agentFileLocations } from "./agentFileLocations";
import {
  POPUP_COMMAND_NAMES,
  POPUP_COMMANDS,
  type DialogCommand,
  type PopupCommand,
} from "./popupCommands";
import { ThreadDetailsUsage } from "./ThreadDetailsUsage";
import { ThreadSubagentsPanel } from "./ThreadSubagentsPanel";

export interface CommandPopupChat {
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  /** False for a new chat that has not been sent yet. */
  readonly started: boolean;
  readonly provider: ServerProvider | null;
  readonly providerHome: string | null;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly modelLabel: string | null;
  readonly usageModel: string | null;
  readonly usageSources: UsageLimitSourceSnapshots;
  readonly cwd: string | null;
  readonly contextWindow: ContextWindowSnapshot | null;
}

/** Whether a command can go to the agent as a message, or why it cannot. */
export type SendToAgent =
  | { readonly kind: "unsupported" }
  | { readonly kind: "blocked"; readonly reason: string }
  | { readonly kind: "ready"; readonly send: () => void };

export interface CommandPopupProps {
  readonly command: PopupCommand;
  /** Set for a command whose picker or panel could not open. */
  readonly unavailable: string | null;
  readonly chat: CommandPopupChat;
  readonly sendToAgent: SendToAgent;
  readonly onRunCommand: (command: PopupCommand) => void;
  readonly onClose: () => void;
}

export function CommandPopup(props: CommandPopupProps) {
  const m = useMessages();
  const { command, onClose } = props;
  const definition = POPUP_COMMANDS[command];
  // Closing animates, so the dialog outlives `open` and reports back once it is gone.
  const [open, setOpen] = useState(true);
  const popupRef = useRef<HTMLDivElement>(null);
  const [afterClose, setAfterClose] = useState<(() => void) | null>(null);
  const closeThen = (action: () => void) => {
    setAfterClose(() => action);
    setOpen(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(nextOpen) => {
        if (nextOpen) return;
        onClose();
        afterClose?.();
      }}
    >
      {/* The window itself takes focus, so no control starts with a focus ring. */}
      <DialogPopup ref={popupRef} initialFocus={popupRef} data-command-popup={command}>
        <DialogHeader>
          <DialogTitle>
            {m(definition.title)}{" "}
            <code className="font-normal text-muted-foreground text-sm">/{command}</code>
          </DialogTitle>
          <DialogDescription>{m(definition.description)}</DialogDescription>
        </DialogHeader>
        {props.unavailable !== null || definition.surface.kind !== "dialog" ? (
          <DialogPanel>
            <MissingData>{props.unavailable}</MissingData>
          </DialogPanel>
        ) : (
          <CommandBody {...props} command={command as DialogCommand} closeThen={closeThen} />
        )}
        <SendToAgentRow command={command} sendToAgent={props.sendToAgent} closeThen={closeThen} />
      </DialogPopup>
    </Dialog>
  );
}

type CommandBodyProps = Omit<CommandPopupProps, "command"> & {
  readonly command: DialogCommand;
  readonly closeThen: (action: () => void) => void;
};

function CommandBody(props: CommandBodyProps) {
  switch (props.command) {
    case "help":
      return <HelpBody {...props} />;
    case "status":
      return <StatusBody {...props} />;
    case "context":
      return <ContextBody {...props} />;
    case "cost":
      return <CostBody {...props} />;
    case "skills":
      return <SkillsBody {...props} />;
    case "agents":
      return <AgentsBody {...props} />;
    case "hooks":
    case "memory":
      return <FilesBody {...props} kind={props.command} />;
    case "update":
      return <UpdateBody {...props} />;
  }
}

function MissingData({ children }: { readonly children: ReactNode }) {
  return (
    <p className="rounded-lg border bg-muted/40 p-3 text-sm" role="status">
      {children}
    </p>
  );
}

/** The window replaces the agent's own command of that name, so this keeps that one in reach. */
function SendToAgentRow({
  command,
  sendToAgent,
  closeThen,
}: Pick<CommandPopupProps, "command" | "sendToAgent"> & {
  readonly closeThen: (action: () => void) => void;
}) {
  if (sendToAgent.kind === "unsupported") return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-6 py-3">
      <p className="min-w-40 flex-1 text-muted-foreground text-xs">
        {sendToAgent.kind === "blocked" ? (
          sendToAgent.reason
        ) : (
          <T>
            Posts <Var>{`/${command}`}</Var> as a message in this chat. Your draft stays.
          </T>
        )}
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={sendToAgent.kind === "blocked"}
        onClick={() => {
          if (sendToAgent.kind === "ready") closeThen(sendToAgent.send);
        }}
      >
        <T>Send to the agent</T>
      </Button>
    </div>
  );
}

function Rows({ children }: { readonly children: ReactNode }) {
  return <dl className="divide-y divide-border/60 text-sm">{children}</dl>;
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex gap-4 py-2 first:pt-0 last:pb-0">
      <dt className="w-24 shrink-0 text-muted-foreground sm:w-32">{label}</dt>
      <dd className="min-w-0 flex-1 wrap-anywhere">{children}</dd>
    </div>
  );
}

function CopyPathButton({ path }: { readonly path: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "path",
      unavailableMessage: msg("Clipboard API is unavailable while copying path."),
      failureMessage: msg("Failed to copy path to the clipboard."),
    },
  });
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={gt`Copy ${{ path }}`}
      onClick={() => copyToClipboard(path, undefined)}
    >
      {isCopied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

function PathValue({ path }: { readonly path: string }) {
  return (
    <span className="flex items-start justify-between gap-2">
      <code dir="ltr" className="min-w-0 py-0.5 text-xs wrap-anywhere">
        {path}
      </code>
      <CopyPathButton path={path} />
    </span>
  );
}

function agentName(chat: CommandPopupChat) {
  return chat.provider?.displayName?.trim() || chat.provider?.driver || null;
}

function HelpBody({ closeThen, onRunCommand }: CommandBodyProps) {
  const m = useMessages();
  return (
    <DialogPanel>
      <p className="text-muted-foreground text-xs">
        <T>Text after a command sends it to the agent instead, as in “/status today”.</T>
      </p>
      <ul className="-mx-2">
        {POPUP_COMMAND_NAMES.filter((name) => name !== "help").map((name) => (
          <li key={name}>
            <button
              type="button"
              className="flex min-h-11 w-full cursor-pointer items-baseline gap-3 rounded-md px-2 py-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:min-h-0 sm:py-1.5"
              onClick={() => closeThen(() => onRunCommand(name))}
            >
              <code className="w-24 shrink-0 text-xs sm:w-28">/{name}</code>
              <span className="min-w-0 text-muted-foreground">
                {m(POPUP_COMMANDS[name].description)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </DialogPanel>
  );
}

function StatusBody({ chat }: CommandBodyProps) {
  const gt = useGT();
  const m = useMessages();
  const environment = useEnvironment(chat.environmentId);
  const serverVersion = environment?.serverConfig?.environment.serverVersion ?? null;
  const { provider } = chat;
  const signIn = provider ? getProviderSummary(provider, m) : null;
  const agentVersion = getProviderVersionLabel(provider?.version);
  return (
    <DialogPanel>
      <Rows>
        <Row label={gt`Concordia`}>
          {serverVersion !== null && serverVersion !== APP_VERSION
            ? gt`${{ version: APP_VERSION }} (server ${{ serverVersion }})`
            : APP_VERSION}
        </Row>
        <Row label={gt`Machine`}>{environment?.label ?? gt`Not connected`}</Row>
        <Row label={gt({ context: "the coding agent of a chat" })`Agent`}>
          {agentName(chat) ?? gt`No agent is set up for this chat`}
          {agentVersion ? <span className="text-muted-foreground"> {agentVersion}</span> : null}
        </Row>
        <Row label={gt`Sign-in`}>
          {signIn?.headline ?? gt`Unknown`}
          {signIn?.detail ? (
            <p className="mt-0.5 text-muted-foreground text-xs">{signIn.detail}</p>
          ) : null}
        </Row>
        <Row label={gt({ context: "the signed-in account" })`Account`}>
          {provider?.auth.email ? (
            <RedactedSensitiveText
              value={provider.auth.email}
              ariaLabel={gt`Show or hide the account email`}
              revealTooltip={gt`Show email`}
              hideTooltip={gt`Hide email`}
              className="text-sm"
            />
          ) : (
            <span className="text-muted-foreground">{gt`The agent does not report an account`}</span>
          )}
        </Row>
        <Row label={gt({ context: "AI model" })`Model`}>
          {chat.modelLabel ?? gt`No model is chosen`}
        </Row>
        <Row label={gt({ context: "a folder on disk" })`Folder`}>
          {chat.cwd === null ? (
            <span className="text-muted-foreground">{gt`This chat has no folder yet`}</span>
          ) : (
            <PathValue path={chat.cwd} />
          )}
        </Row>
      </Rows>
    </DialogPanel>
  );
}

/** Why this chat shows no token counts. */
function useNoTokensReason(chat: CommandPopupChat) {
  const gt = useGT();
  const agent = agentName(chat) ?? gt`The agent`;
  if (!chat.started) return gt`This chat has not started, so there is nothing to count yet.`;
  if (chat.provider?.reportsContextWindow === false) {
    return gt`${{ agent }} does not report how full its context is.`;
  }
  return gt`${{ agent }} has not reported any tokens for this chat yet.`;
}

function TokenRows({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const count = (tokens: number) => tokens.toLocaleString(locale);
  const { inputTokens, cachedInputTokens, outputTokens } = usage;
  return (
    <Rows>
      {inputTokens != null ? (
        <Row label={gt({ context: "tokens sent to the model" })`Input`}>{count(inputTokens)}</Row>
      ) : null}
      {cachedInputTokens != null && cachedInputTokens > 0 ? (
        <Row label={gt({ context: "input tokens read from cache" })`From cache`}>
          {count(cachedInputTokens)}
        </Row>
      ) : null}
      {outputTokens != null ? (
        <Row label={gt({ context: "tokens the model wrote" })`Output`}>{count(outputTokens)}</Row>
      ) : null}
      {usage.autoCompactThreshold != null && usage.autoCompactThreshold > 0 ? (
        <Row label={gt`Compacts at`}>
          {gt`${{ tokens: count(usage.autoCompactThreshold) }} tokens`}
        </Row>
      ) : null}
    </Rows>
  );
}

function ContextMeter({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const used = usage.usedTokens.toLocaleString(locale);
  const max = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const percent =
    max === null || usage.usedPercentage === null
      ? null
      : Math.round(Math.max(0, Math.min(100, usage.usedPercentage)));
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-semibold text-2xl tabular-nums">
          {percent === null ? used : gt`${{ percent }}% used`}
        </span>
        <span className="text-muted-foreground text-sm tabular-nums">
          {max === null
            ? gt`${{ used }} tokens used`
            : gt`${{ used }} of ${{ max: max.toLocaleString(locale) }} tokens`}
        </span>
      </div>
      {percent === null ? null : (
        <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className={
              percent >= 90
                ? "h-full rounded-full bg-error"
                : percent >= 80
                  ? "h-full rounded-full bg-warning"
                  : "h-full rounded-full bg-foreground/70"
            }
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
    </div>
  );
}

function ContextBody(props: CommandBodyProps) {
  const noTokens = useNoTokensReason(props.chat);
  const usage = props.chat.contextWindow;
  return (
    <DialogPanel>
      {usage === null ? (
        <MissingData>{noTokens}</MissingData>
      ) : (
        <>
          <ContextMeter usage={usage} />
          <TokenRows usage={usage} />
        </>
      )}
    </DialogPanel>
  );
}

function CostBody(props: CommandBodyProps) {
  const { chat } = props;
  const noTokens = useNoTokensReason(chat);
  return (
    <DialogPanel>
      {chat.contextWindow === null ? (
        <p className="text-muted-foreground text-sm">{noTokens}</p>
      ) : (
        <>
          <ContextMeter usage={chat.contextWindow} />
          <TokenRows usage={chat.contextWindow} />
        </>
      )}
      <div className="-mx-2 empty:hidden">
        <ThreadDetailsUsage
          environmentId={chat.environmentId}
          providerInstanceId={chat.provider?.instanceId ?? null}
          model={chat.usageModel}
          sources={chat.usageSources}
          cwd={chat.cwd}
        />
      </div>
      <MissingData>
        <T>
          Concordia does not record a price for a single chat. The Usage page adds up the cost by
          day and model.
        </T>
      </MissingData>
      <Button size="sm" variant="outline" render={<Link to="/usage" />} onClick={props.onClose}>
        <T>Open usage</T>
      </Button>
    </DialogPanel>
  );
}

const SKILL_FILTER_MINIMUM = 9;

function SkillsBody(props: CommandBodyProps) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const { chat } = props;
  const skills = dedupeProviderSkillsByName(chat.skills.filter(isProviderSkillUserInvocable));
  const shown = query.trim() ? searchProviderSkills(skills, query) : skills;
  if (skills.length === 0) {
    const agent = agentName(chat) ?? gt`The agent`;
    return (
      <DialogPanel>
        <MissingData>{gt`${{ agent }} reports no skills for this chat's folder.`}</MissingData>
      </DialogPanel>
    );
  }
  return (
    <DialogPanel>
      <p className="text-muted-foreground text-xs">
        <T>Type $ in the message box to use one.</T>
      </p>
      {skills.length >= SKILL_FILTER_MINIMUM ? (
        <Input
          type="search"
          value={query}
          placeholder={gt`Filter skills`}
          aria-label={gt`Filter skills`}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      ) : null}
      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">{gt`No skill matches.`}</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {shown.map((skill) => {
            const description = skill.shortDescription ?? skill.description;
            return (
              <li key={skill.path || skill.name} className="py-2 first:pt-0 last:pb-0">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium">{formatProviderSkillDisplayName(skill)}</span>
                  <code className="text-muted-foreground text-xs">${skill.name}</code>
                </p>
                {description ? (
                  <p className="line-clamp-2 text-muted-foreground text-xs">{description}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </DialogPanel>
  );
}

function AgentsBody(props: CommandBodyProps) {
  if (!props.chat.started) {
    return (
      <DialogPanel>
        <MissingData>
          <T>This chat has not started, so it has no subagents yet.</T>
        </MissingData>
      </DialogPanel>
    );
  }
  return (
    <div className="flex min-h-40 flex-col px-4 pb-4">
      <ThreadSubagentsPanel
        threadRef={props.chat.threadRef}
        // The chat opens behind this window.
        onOpenChat={() => props.closeThen(() => {})}
      />
    </div>
  );
}

function FilesBody(props: CommandBodyProps & { readonly kind: "hooks" | "memory" }) {
  const gt = useGT();
  const { chat, kind } = props;
  const agent = agentName(chat) ?? gt`The agent`;
  const locations =
    chat.provider === null
      ? null
      : agentFileLocations(kind, chat.provider.driver, {
          home: chat.providerHome,
          project: chat.cwd,
        });
  if (locations === null) {
    return (
      <DialogPanel>
        <MissingData>
          {kind === "hooks"
            ? gt`Concordia does not know where ${{ agent }} keeps its hooks.`
            : gt`Concordia does not know where ${{ agent }} keeps its instructions.`}
        </MissingData>
      </DialogPanel>
    );
  }
  const groups = [
    { scope: "home", label: gt`For every project` },
    { scope: "project", label: gt`For this project` },
  ] as const;
  return (
    <DialogPanel>
      <p className="text-muted-foreground text-xs">
        {gt`${{ agent }} looks in these places. Concordia does not open the files here, and some may not exist.`}
      </p>
      {groups.map(({ scope, label }) => {
        const paths = locations.filter((location) => location.scope === scope);
        if (paths.length === 0) return null;
        return (
          <section key={scope}>
            <h3 className="mb-1 font-medium text-sm">{label}</h3>
            <ul>
              {paths.map(({ path }) => (
                <li key={path}>
                  <PathValue path={path} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </DialogPanel>
  );
}

/** Asks the desktop app for its release check once per window, unless it already has an update. */
function useReleaseCheck(state: DesktopUpdateState | null, allowed: boolean) {
  const m = useMessages();
  const [result, setResult] = useState<{ readonly failure: string | null } | null>(null);
  const asked = useRef(false);
  const askForCheck = window.desktopBridge?.checkForUpdate;
  const wanted =
    allowed &&
    askForCheck !== undefined &&
    state !== null &&
    canCheckForUpdate(state) &&
    resolveDesktopUpdateButtonAction(state) === "none";
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the desktop app, which looks for releases over the network, once its first state has arrived
  useEffect(() => {
    if (!wanted || asked.current) return;
    asked.current = true;
    void askForCheck().then(
      ({ checked, state }) =>
        setResult({
          // Refused because a check already runs, whose result arrives in the app's state.
          failure:
            checked || state.status === "checking"
              ? null
              : (getDesktopUpdateDisabledReason(state, undefined, m) ??
                state.message ??
                m(msg("Automatic updates are not available in this build."))),
        }),
      (error: unknown) =>
        setResult({ failure: thrownErrorMessage(error, m) ?? m(msg("Update check failed.")) }),
    );
  }, [wanted, askForCheck, m]);
  return result;
}

function UpdateBody(props: CommandBodyProps) {
  const gt = useGT();
  const m = useMessages();
  const { chat } = props;
  const environment = useEnvironment(chat.environmentId);
  const desktop = useDesktopUpdateState();
  const updateServer = useServerUpdate();
  const canUpdate = useAtomValue(
    environmentSession.sessionStateAtom(chat.environmentId),
    canUpdateServer,
  );
  const denial = managedUpdatesDenial(useManagedPolicy(chat.environmentId), m);
  const [asked, setAsked] = useState<UpdateOffer | null>(null);
  const check = useReleaseCheck(desktop, denial === undefined);
  const serverConfig = environment?.serverConfig ?? null;
  const serverVersion = serverConfig?.environment.serverVersion ?? null;
  const mismatch = resolveServerConfigVersionMismatch(serverConfig, m);
  const selfUpdate = resolveServerSelfUpdateCapability(serverConfig);
  const desktopAppUpdate = supportsDesktopAppUpdate(serverConfig);
  const bridge = window.desktopBridge;
  const serverLabel = environment?.label ?? gt`this machine`;

  const checkResult = (): string => {
    if (!bridge) {
      return gt`Only the desktop app can look for new versions, so this page cannot tell whether one exists.`;
    }
    if (desktop === null) return gt`The desktop app has not reported its version yet.`;
    const disabled = getDesktopUpdateDisabledReason(desktop, undefined, m);
    if (disabled === null && (check === null || desktop.status === "checking")) {
      return gt`Looking for a new version…`;
    }
    const failure =
      disabled ??
      check?.failure ??
      (desktop.status === "error" ? getDesktopUpdateButtonTooltip(desktop, m) : null);
    if (failure !== null) return gt`Could not look for a new version. ${{ reason: failure }}`;
    if (desktop.status === "manual" && desktop.availableVersion) {
      return gt`Version ${{ version: desktop.availableVersion }} is available. ${{ guidance: m(manualUpdateGuidance) }}`;
    }
    if (desktop.status !== "up-to-date") return gt`Looking for a new version…`;
    return gt`Concordia looked for a new version just now. This is the newest one.`;
  };

  const serverUpdatable =
    mismatch !== null &&
    canUpdate &&
    selfUpdate !== null &&
    (selfUpdate !== "desktop-managed" || desktopAppUpdate) &&
    !crossesReleaseTrack(mismatch.serverVersion, mismatch.clientVersion);
  const offer =
    denial === undefined
      ? resolveUpdateOffer({
          desktop: bridge ? desktop : null,
          server: serverUpdatable
            ? { environmentId: chat.environmentId, version: mismatch.clientVersion }
            : null,
        })
      : null;
  const confirming = isSameUpdate(asked, offer);

  const text = (): string => {
    switch (offer?.kind) {
      case "install":
        return confirming
          ? gt`Update to ${{ version: offer.version }}? Concordia closes and opens again. Running tasks stop.`
          : gt`Version ${{ version: offer.version }} is ready to install.`;
      case "download":
        return gt`Version ${{ version: offer.version }} is available. Download it first; nothing changes until you install it.`;
      case "server":
        return confirming
          ? gt`Update the server on ${{ serverLabel }} to ${{ version: offer.version }}? It restarts, and running tasks stop.`
          : gt`The server on ${{ serverLabel }} runs another version than this app.`;
      case undefined:
        if (denial !== undefined) return denial;
        if (desktop?.status === "downloading") return gt`An update is downloading.`;
        return mismatch === null
          ? checkResult()
          : gt`The server on ${{ serverLabel }} runs another version than this app. It cannot be updated from here.`;
    }
  };
  const start = (update: UpdateOffer) => {
    if (update.kind === "server") {
      void updateServer({
        environmentId: update.environmentId,
        serverLabel,
        selfUpdate,
        desktopAppUpdate,
        targetVersion: update.version,
      });
    } else if (bridge && update.kind === "download") {
      void downloadLocalUpdate(bridge, { notifyDownloaded: true });
    } else if (bridge) {
      void installLocalUpdate(bridge, update.version);
    }
  };

  return (
    <>
      <DialogPanel>
        <Rows>
          <Row label={gt`This app`}>{APP_VERSION}</Row>
          <Row label={gt({ context: "the Concordia server" })`Server`}>
            {serverVersion ?? gt`Not connected`}
          </Row>
          <Row label={agentName(chat) ?? gt({ context: "the coding agent of a chat" })`Agent`}>
            {getProviderVersionLabel(chat.provider?.version) ?? gt`Unknown`}
          </Row>
        </Rows>
        <MissingData>{text()}</MissingData>
      </DialogPanel>
      {offer !== null ? (
        <DialogFooter>
          {confirming ? (
            <Button variant="outline" onClick={() => setAsked(null)}>
              <T>Cancel</T>
            </Button>
          ) : null}
          <DialogAction
            onClick={() => {
              if (confirming || offer.kind === "download") props.closeThen(() => start(offer));
              else setAsked(offer);
            }}
          >
            {offer.kind === "download"
              ? gt({ context: "verb, downloads the update" })`Download`
              : confirming
                ? gt`Update now`
                : gt({ context: "verb, asks before updating" })`Update…`}
          </DialogAction>
        </DialogFooter>
      ) : null}
    </>
  );
}
