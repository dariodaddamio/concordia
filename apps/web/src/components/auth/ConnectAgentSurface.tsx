import {
  type AuthMcpApprovalDecision,
  type AuthMcpApprovalDetails,
  AuthMcpApprovalError,
  AuthMcpClientAccess,
  AuthMcpAuthorizationRequest,
  isRuntimeModeAbove,
  parseMcpApprovalCode,
} from "@concordia/contracts";
import { managedRuntimeModeCeilingMessage } from "@concordia/client-runtime/contract-labels";
import { isLoopbackHost } from "@concordia/shared/preview";
import { EyeIcon, type LucideIcon } from "lucide-react";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { getMessages, msg, T, useGT, useMessages, Var, type Msg } from "gt-react";
import { useEffectEvent, type ReactNode, useEffect, useState } from "react";

import type { MessageResolver } from "../../i18n/messages";

import { PrimaryEnvironmentHttpClient } from "~/environments/primary/httpClient";
import { runPrimaryHttp } from "~/lib/runtime";
import {
  agentRedirectUrl,
  resolveApprovalDecision,
  resolveMcpAccess,
} from "./ConnectAgentSurface.logic";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { RadioCard, RadioGroup } from "../ui/radio-group";
import { Spinner } from "../ui/spinner";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";

export const accessConfig: Record<
  AuthMcpClientAccess,
  { readonly label: string | Msg; readonly description: string; readonly icon: LucideIcon }
> = {
  "read-only": {
    label: msg("Read only"),
    description: msg("Read projects and chats. Cannot start, message or change anything."),
    icon: EyeIcon,
  },
  ...runtimeModeConfig,
};

const ARM_DELAY_MS = 700;
const UNSAFE_REDIRECT = msg("The environment returned an address this page will not open.");

function followRedirect(url: string): boolean {
  const safe = agentRedirectUrl(url);
  if (safe !== null) window.location.replace(safe);
  return safe !== null;
}

function redirectsToThisComputer(redirectHost: string): boolean {
  return isLoopbackHost(new URL(`http://${redirectHost}`).hostname);
}

type Loaded =
  | { readonly status: "loading" }
  | { readonly status: "invalid"; readonly message: string }
  | { readonly status: "ready"; readonly details: AuthMcpApprovalDetails };

const UNREACHABLE = msg("Could not reach this environment. Try again.");
const isApprovalError = Schema.is(AuthMcpApprovalError);

type McpApprovalAnswer<A> =
  | { readonly kind: "ok"; readonly value: A }
  | { readonly kind: "redirect"; readonly url: string }
  | { readonly kind: "error"; readonly message: string };

async function runApproval<A>(
  call: (
    client: Context.Service.Shape<typeof PrimaryEnvironmentHttpClient>,
  ) => Effect.Effect<A | { readonly redirectTo: string }, unknown>,
): Promise<McpApprovalAnswer<A>> {
  const m = await getMessages();
  return runPrimaryHttp(
    PrimaryEnvironmentHttpClient.pipe(
      Effect.flatMap(call),
      Effect.map((value): McpApprovalAnswer<A> =>
        typeof value === "object" && value !== null && "redirectTo" in value
          ? { kind: "redirect", url: value.redirectTo }
          : { kind: "ok", value: value as A },
      ),
      Effect.catch((error) =>
        Effect.succeed<McpApprovalAnswer<A>>({
          kind: "error",
          message: isApprovalError(error) ? error.message : m(UNREACHABLE),
        }),
      ),
    ),
  ).catch((): McpApprovalAnswer<A> => ({ kind: "error", message: m(UNREACHABLE) }));
}

const loadApproval = (authorization: AuthMcpAuthorizationRequest) =>
  runApproval<AuthMcpApprovalDetails>((client) =>
    client.mcpOAuth.approval({ headers: {}, payload: authorization }),
  );
const sendDecision = (
  authorization: AuthMcpAuthorizationRequest,
  decision: AuthMcpApprovalDecision,
) =>
  runApproval<unknown>((client) =>
    client.mcpOAuth.decision({ headers: {}, payload: { authorization, decision } }),
  );

const decodeAuthorizationRequest = Schema.decodeSync(AuthMcpAuthorizationRequest);

/** The agent's OAuth request from this page's query; other parameters are ignored. */
function readAuthorizationRequest(): AuthMcpAuthorizationRequest {
  return decodeAuthorizationRequest(Object.fromEntries(new URL(window.location.href).searchParams));
}

/** The consent screen for one agent sign-in, approved with a code or this browser's session. */
export function ConnectAgentSurface() {
  const [authorization] = useState(readAuthorizationRequest);
  const gt = useGT();
  const messages = useMessages();
  const readMessages = useEffectEvent(() => messages);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [requestedAccess, setAccess] = useState<AuthMcpClientAccess | null>(null);
  const [pairingCode, setPairingCode] = useState("");
  const [armed, setArmed] = useState(false);
  const access = resolveMcpAccess(
    requestedAccess,
    loaded.status === "ready" ? loaded.details.runtimeModeCeiling : undefined,
    pairingCode.trim().length > 0,
  );
  const [errorMessage, setErrorMessage] = useState("");
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- fetches the MCP OAuth approval and redirects the window or stores details, ignoring stale answers
  useEffect(() => {
    let cancelled = false;
    void loadApproval(authorization).then((answer) => {
      if (cancelled) return;
      if (answer.kind === "redirect") {
        if (!followRedirect(answer.url)) {
          setLoaded({ status: "invalid", message: readMessages()(UNSAFE_REDIRECT) });
        }
        return;
      }
      setLoaded(
        answer.kind === "error"
          ? { status: "invalid", message: answer.message }
          : { status: "ready", details: answer.value },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [authorization]);

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- keeps Approve off briefly after the page shows or regains focus, so a click aimed at another window cannot land on it
  useEffect(() => {
    if (loaded.status !== "ready") return;
    let timer = window.setTimeout(() => setArmed(true), ARM_DELAY_MS);
    const rearm = () => {
      setArmed(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setArmed(true), ARM_DELAY_MS);
    };
    window.addEventListener("focus", rearm);
    document.addEventListener("visibilitychange", rearm);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", rearm);
      document.removeEventListener("visibilitychange", rearm);
    };
  }, [loaded.status]);

  const decide = async (choice: "approve" | "deny", details: AuthMcpApprovalDetails) => {
    const decision: AuthMcpApprovalDecision | null =
      choice === "deny"
        ? { _tag: "deny" }
        : resolveApprovalDecision({ code: pairingCode, access, details });
    if (decision === null) return;
    setPending(choice);
    setErrorMessage("");
    const answer = await sendDecision(authorization, decision);
    if (answer.kind === "redirect" && followRedirect(answer.url)) return;
    setPending(null);
    setErrorMessage(
      answer.kind === "error"
        ? answer.message
        : answer.kind === "redirect"
          ? messages(UNSAFE_REDIRECT)
          : gt`The sign-in could not continue.`,
    );
  };

  if (loaded.status === "loading") {
    return (
      <StandalonePage>
        <ConnectAgentHeading
          title={gt`Checking the sign-in request`}
          description={gt`One moment while this environment verifies the agent's request.`}
        />
        <Spinner className="mt-6" size="lg" tone="muted" />
      </StandalonePage>
    );
  }

  if (loaded.status === "invalid") {
    return (
      <StandalonePage>
        <ConnectAgentHeading
          title={gt`This sign-in cannot continue`}
          description={loaded.message}
        />
        <p className="mt-4 text-sm text-muted-foreground">
          <T>Close this page and start the sign-in again from your agent.</T>
        </p>
      </StandalonePage>
    );
  }

  const { details } = loaded;
  const canApprove =
    armed &&
    pending === null &&
    resolveApprovalDecision({ code: pairingCode, access, details }) !== null;
  // A code can name its own access level, so the page does not ask again.
  const codeAccess = parseMcpApprovalCode(pairingCode)?.access;
  const approveLevel = codeAccess ?? access;

  return (
    <StandalonePage>
      <ConnectAgentHeading
        title={gt`Connect ${{ app: details.clientName }}`}
        description={
          <T>
            This agent wants to use the chats in every project on{" "}
            <span className="font-medium text-foreground">
              <Var>{details.environmentHost}</Var>
            </span>
            .
          </T>
        }
      />
      <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          <T context="the app requesting access">App</T>
        </dt>
        <dd className="min-w-0 break-words">
          <T>
            <Var>{details.clientName}</Var>{" "}
            <span className="text-muted-foreground">· name set by the app</span>
          </T>
        </dd>
        <dt className="text-muted-foreground">
          <T>Access goes to</T>
        </dt>
        <dd className="min-w-0 break-words font-medium">
          {redirectsToThisComputer(details.redirectHost) ? (
            <T>
              <Var>{details.redirectHost}</Var>
              <span className="font-normal text-muted-foreground">
                {" "}
                on the computer that opened this page
              </span>
            </T>
          ) : (
            <T>
              <Var>{details.redirectHost}</Var>
              <span className="font-normal text-muted-foreground">
                {" "}
                · whoever runs it gets this access
              </span>
            </T>
          )}
        </dd>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        <T>Only approve a sign-in you just started.</T>
      </p>

      <form
        className="mt-6 space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canApprove) void decide("approve", details);
        }}
      >
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="connect-agent-pairing-code">
            <T>Sign-in code</T>
          </label>
          <Input
            id="connect-agent-pairing-code"
            autoCapitalize="none"
            autoComplete="one-time-code"
            autoCorrect="off"
            disabled={pending !== null}
            nativeInput
            onChange={(event) => setPairingCode(event.currentTarget.value)}
            placeholder={gt`Paste a code`}
            spellCheck={false}
            data-broadcast-field
            value={pairingCode}
          />
          <p className="text-xs text-muted-foreground">
            <T>
              Get one from Settings → Phone & computers, or{" "}
              <code>concordia auth pairing create</code> on this machine.
            </T>
          </p>
        </div>

        {codeAccess ? (
          <p className="text-sm">
            <span className="text-muted-foreground">
              <T context="access level">Access</T>
            </span>{" "}
            <span className="font-medium">{messages(accessConfig[codeAccess].label)}</span>
          </p>
        ) : (
          <div className="space-y-2">
            <span id="connect-agent-access-label" className="text-sm font-medium">
              <T>What it may do</T>
            </span>
            <RadioGroup
              aria-labelledby="connect-agent-access-label"
              value={access}
              onValueChange={(value) => setAccess(value as AuthMcpClientAccess)}
            >
              {AuthMcpClientAccess.literals.map((option) => (
                <AccessOption
                  key={option}
                  access={option}
                  disabledReason={ceilingReason(details, option, messages)}
                />
              ))}
            </RadioGroup>
            <p className="text-xs text-muted-foreground">
              <T>
                Beyond read only, it can start, message and stop chats, and none of them can run
                with more than the mode you pick.
              </T>
            </p>
          </div>
        )}

        {errorMessage ? (
          <Alert variant="error">
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button disabled={!canApprove} type="submit">
            {pending === "approve"
              ? gt`Approving…`
              : gt`Approve ${{ level: messages(accessConfig[approveLevel].label) }}`}
          </Button>
          <Button
            disabled={pending !== null}
            onClick={() => void decide("deny", details)}
            type="button"
            variant="outline"
          >
            {pending === "deny" ? gt`Denying…` : gt`Deny`}
          </Button>
        </div>
      </form>
    </StandalonePage>
  );
}

function ConnectAgentHeading({
  title,
  description,
}: {
  readonly title: string;
  readonly description: ReactNode;
}) {
  const gt = useGT();
  return (
    <StandalonePageHeader context={gt`Agent sign-in`} title={title} description={description} />
  );
}

/** Why a managed policy keeps `access` from being granted, or undefined when it may be. */
function ceilingReason(
  details: AuthMcpApprovalDetails,
  access: AuthMcpClientAccess,
  resolve: MessageResolver,
) {
  const ceiling = details.runtimeModeCeiling;
  return ceiling === undefined ||
    access === "read-only" ||
    !isRuntimeModeAbove(access, ceiling.maxRuntimeMode)
    ? undefined
    : managedRuntimeModeCeilingMessage(ceiling.organization, ceiling.maxRuntimeMode, resolve);
}

function AccessOption({
  access,
  disabledReason,
}: {
  readonly access: AuthMcpClientAccess;
  readonly disabledReason: string | undefined;
}) {
  const messages = useMessages();
  const { label, description, icon: Icon } = accessConfig[access];
  return (
    <RadioCard
      value={access}
      disabled={disabledReason !== undefined}
      icon={<Icon />}
      title={messages(label)}
      description={disabledReason ?? messages(description)}
    />
  );
}
