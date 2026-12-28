import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { resolveProviderInstanceDisplayName } from "@concordia/client-runtime/state/provider-instance-display";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
} from "@concordia/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  AppWindowIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  DownloadIcon,
  UserRoundIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { useBroadcastModeEnabled } from "../../hooks/useBroadcastMode";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { RulesReview } from "../rules/RulesReview";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";
import { ACCOUNT_ROLE_COPY, type AccountRoleChoice } from "../../accountRoleCopy";
import { AccountRoleSelect, useSupportsAccountRoles } from "./AccountRole";
import { accountNameFromEmail, accountSetupView, findSameAccount } from "./accountSetup.logic";
import { ProviderAuthLinkButtons, ProviderAuthSteps } from "./ProviderAuthSteps";
import { providerClients } from "./providerDriverMeta";
import { AtLimitQuestionDialog, useAtLimitQuestionOpen } from "./AtLimitQuestion";
import type { AccountSetup } from "./useAddAccount";
import { type ProviderAuthFlow, useProviderAuthFlow } from "./useProviderAuthFlow";

export function AddAccountDialog({
  environmentId,
  environmentLabel,
  setup,
  onRetry,
  onClearError,
  onAdded,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly setup: AccountSetup;
  /** The account is confirmed and saved. The window stays open until the person closes it. */
  readonly onAdded?: (() => void) | undefined;
  readonly onRetry: () => void;
  readonly onClearError: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const label = providerClients.get(setup.driver)?.label ?? String(setup.driver);
  const header = (
    <WizardHeader
      title={gt`Add ${{ provider: label }} account`}
      description={gt`On ${{ environment: environmentLabel }}. Your other accounts stay signed in.`}
    />
  );
  if (setup.instanceId !== null) {
    return (
      <AccountSignIn
        key={setup.instanceId}
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        driver={setup.driver}
        label={label}
        instanceId={setup.instanceId}
        startedFlowId={setup.flowId}
        startError={setup.error}
        header={header}
        onClearError={onClearError}
        onAdded={onAdded}
        onClose={onClose}
      />
    );
  }
  return (
    <AccountDialog header={header} onClose={onClose}>
      {setup.cancelling ? (
        <Cancelling />
      ) : setup.error === null ? (
        <>
          <WizardPanel>
            <Step
              icon={<Spinner size="lg" tone="muted" />}
              title={gt`Creating a folder for the account…`}
            >
              <T>The new account keeps its sign-in there, apart from your other accounts.</T>
            </Step>
          </WizardPanel>
          <WizardFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              <T>Cancel</T>
            </Button>
          </WizardFooter>
        </>
      ) : (
        <>
          <WizardPanel>
            <Step
              icon={<CircleAlertIcon className="size-5 text-destructive" />}
              title={gt`The account was not added`}
              alert
            >
              {setup.error}
            </Step>
          </WizardPanel>
          <WizardFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              <T>Close</T>
            </Button>
            {setup.canRetry ? (
              <Button size="sm" onClick={onRetry}>
                <T>Try again</T>
              </Button>
            ) : null}
          </WizardFooter>
        </>
      )}
    </AccountDialog>
  );
}

function AccountDialog({
  header,
  onClose,
  children,
}: {
  readonly header: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <WizardPopup>
        {header}
        {children}
      </WizardPopup>
    </Dialog>
  );
}

function Step({
  icon,
  title,
  alert = false,
  children,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly alert?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-28 items-start gap-3 py-2">
      <span aria-hidden className="flex h-6 shrink-0 items-center">
        {icon}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 role={alert ? "alert" : "status"} className="text-base font-medium text-foreground">
          {title}
        </h3>
        <div className="space-y-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {children}
        </div>
      </div>
    </div>
  );
}

/** Shown until the server confirmed the cancel, so a sign-in that lives on is never out of sight. */
function Cancelling() {
  const gt = useGT();
  return (
    <>
      <WizardPanel>
        <Step
          icon={<Spinner size="lg" tone="muted" />}
          title={gt({ context: "sign-in" })`Cancelling…`}
        />
      </WizardPanel>
      <WizardFooter>
        <Button variant="outline" size="sm" disabled>
          <T>Cancel</T>
        </Button>
      </WizardFooter>
    </>
  );
}

function AccountSignIn({
  environmentId,
  environmentLabel,
  driver,
  label,
  instanceId,
  startedFlowId,
  startError,
  header,
  onClearError,
  onAdded,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly driver: ProviderDriverKind;
  readonly label: string;
  readonly instanceId: ProviderInstanceId;
  readonly startedFlowId: string | null;
  readonly startError: string | null;
  readonly header: ReactNode;
  readonly onAdded: (() => void) | undefined;
  readonly onClearError: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const broadcasting = useBroadcastModeEnabled();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const setsUpRules = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.providerRules === true,
  );
  const confirmAccount = useAtomCommand(serverEnvironment.confirmProviderAccount, {
    reportFailure: false,
    reportDefect: false,
  });
  const flow = useProviderAuthFlow({
    environmentId,
    instanceId,
    readOnly: false,
    exclusive: true,
    startedFlowId,
  });
  const [methodId, setMethodId] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);
  const [role, setRole] = useState<AccountRoleChoice>("none");
  const limitQuestionOpen = useAtLimitQuestionOpen(environmentId);
  const [askingLimit, setAskingLimit] = useState(false);
  const supportsRoles = useSupportsAccountRoles(environmentId);

  const provider = providers.find((candidate) => candidate.instanceId === instanceId);
  const email = provider?.auth.email?.trim() ?? "";
  const same = provider ? findSameAccount(provider, providers) : null;
  const signInError = flow.error ?? startError ?? flow.queryError;
  const view = accountSetupView({
    auth: flow.auth,
    provider,
    pending: flow.pending || flow.awaiting,
    failed: signInError !== null,
    duplicate: same !== null,
  });

  const signIn = () => {
    onClearError();
    void flow.restart(methodId || undefined);
  };
  const switchAccount = () => {
    setSaveError(null);
    onClearError();
    void flow.restart();
  };
  const cancel = async () => {
    onClearError();
    if (await flow.cancel()) onClose();
  };
  const finish = async (displayName: string) => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    // The account on screen: the server refuses if another window changed it since.
    const result = await confirmAccount({
      environmentId,
      input: {
        instanceId,
        flowId: flow.auth?.flowId ?? null,
        email: email || null,
        displayName,
        ...(role === "none" ? {} : { role }),
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      setSavedName(result.value.displayName);
      onAdded?.();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    const operation =
      failure instanceof Error && "operation" in failure ? failure.operation : undefined;
    if (operation === "confirmRemoved") {
      setSaveError(gt`This account was removed. Close this window and add it again.`);
      return;
    }
    if (operation === "confirmChanged") {
      setSaveError(gt`The sign-in changed. Check the account, then confirm it again.`);
      return;
    }
    setSaveError(
      failure instanceof Error
        ? (thrownErrorMessage(failure, m) ?? failure.message)
        : gt`Could not save the account. Try again.`,
    );
  };
  const finishWithEmail = () =>
    void finish(
      accountNameFromEmail(
        email,
        providers
          .filter((candidate) => candidate.instanceId !== instanceId)
          .map((candidate) => resolveProviderInstanceDisplayName(candidate)),
      ),
    );

  const accountError = saveError ?? signInError;
  const saveFailure = accountError ? (
    <p role="alert" className="text-destructive">
      {accountError}
    </p>
  ) : null;
  const roleField = supportsRoles ? (
    <div className="flex flex-col gap-1.5">
      <p>{gt`What is this account for? You can change it later in its settings.`}</p>
      <AccountRoleSelect value={role} disabled={saving} onValueChange={setRole} />
      <p>{m(ACCOUNT_ROLE_COPY[role].line)}</p>
    </div>
  ) : null;
  const account = (
    <div>
      {broadcasting ? (
        <p>
          <T>The email is hidden in broadcast mode.</T>
        </p>
      ) : (
        <p dir="ltr" className="text-base font-medium text-foreground">
          {email}
        </p>
      )}
      {provider?.auth.label ? <p>{provider.auth.label}</p> : null}
    </div>
  );
  const methods = <SignInMethodSelect flow={flow} value={methodId} onValueChange={setMethodId} />;
  const cancelButton = (
    <Button variant="outline" size="sm" onClick={() => void cancel()}>
      <T>Cancel</T>
    </Button>
  );
  const cancelFailure = flow.cancelError ? (
    <p role="alert" className="text-destructive">
      {flow.cancelError}
    </p>
  ) : null;
  // After a cancel that failed, the window must still be closable.
  const cancelFooter = flow.cancelError ? (
    <WizardFooter>
      <Button variant="outline" size="sm" onClick={onClose}>
        <T>Close</T>
      </Button>
      <Button size="sm" onClick={() => void cancel()}>
        <T>Try again</T>
      </Button>
    </WizardFooter>
  ) : (
    <WizardFooter>{cancelButton}</WizardFooter>
  );

  if (savedName !== null) {
    const savedAs = (
      <T>
        Saved as{" "}
        <span className="font-medium text-foreground">
          <Var>{savedName}</Var>
        </span>
        . Choose it in the model picker to use it in a chat.
      </T>
    );
    const goOn = limitQuestionOpen ? () => setAskingLimit(true) : onClose;
    if (askingLimit) {
      return <AtLimitQuestionDialog environmentId={environmentId} onClose={onClose} />;
    }
    return (
      <AccountDialog header={header} onClose={onClose}>
        {setsUpRules ? (
          <RulesReview
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            accounts={[{ instanceId, driver, name: savedName }]}
            skipLabel={gt({ context: "leave out this step" })`Skip`}
            onClose={goOn}
          >
            <p className="mb-5 flex items-start gap-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center">
                <CircleCheckIcon className="size-4 text-success" />
              </span>
              <span>{savedAs}</span>
            </p>
          </RulesReview>
        ) : (
          <>
            <WizardPanel>
              <Step
                icon={<CircleCheckIcon className="size-5 text-success" />}
                title={gt`Account added`}
              >
                <p>{savedAs}</p>
              </Step>
            </WizardPanel>
            <WizardFooter>
              <Button size="sm" onClick={goOn}>
                {limitQuestionOpen
                  ? gt({ context: "verb, goes to the next step" })`Next`
                  : gt`Done`}
              </Button>
            </WizardFooter>
          </>
        )}
      </AccountDialog>
    );
  }

  if (flow.cancelling) {
    return (
      <AccountDialog header={header} onClose={() => {}}>
        <Cancelling />
      </AccountDialog>
    );
  }

  switch (view) {
    case "elsewhere":
      return (
        <AccountDialog header={header} onClose={onClose}>
          <WizardPanel>
            <Step
              icon={<AppWindowIcon className="size-5 text-muted-foreground" />}
              title={gt`This sign-in is open in another window`}
            >
              <p>
                <T>
                  Finish or cancel it in the window or on the device where it was started. If that
                  window is gone, the sign-in ends by itself after 5 minutes and you can start again
                  here.
                </T>
              </p>
            </Step>
          </WizardPanel>
          <WizardFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              <T>Close</T>
            </Button>
          </WizardFooter>
        </AccountDialog>
      );
    case "starting":
    case "verifying":
      return (
        <AccountDialog header={header} onClose={flow.cancelError ? onClose : () => void cancel()}>
          <WizardPanel>
            <Step
              icon={<Spinner size="lg" tone="muted" />}
              title={view === "starting" ? gt`Starting sign-in…` : gt`Checking your account…`}
            >
              {cancelFailure}
            </Step>
          </WizardPanel>
          {cancelFooter}
        </AccountDialog>
      );
    case "waiting":
      return (
        <AccountDialog header={header} onClose={flow.cancelError ? onClose : () => void cancel()}>
          <WizardPanel>
            <Step
              icon={<Spinner size="lg" tone="muted" />}
              title={
                flow.interaction?.type === "credentials"
                  ? gt`Enter your credentials below.`
                  : gt`Waiting for you to sign in`
              }
            >
              {flow.interaction?.type === "credentials" ? null : (
                <>
                  <p>
                    <T>
                      On the sign-in page, choose the account you want to add. If the page picks one
                      for you, sign out there first or open the link in a private window.
                    </T>
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ProviderAuthLinkButtons flow={flow} disabled={flow.pending} primary />
                  </div>
                </>
              )}
              <ProviderAuthSteps flow={flow} driver={driver} disabled={flow.pending} />
              {signInError ? (
                <p role="alert" className="text-destructive">
                  {signInError}
                </p>
              ) : null}
              {cancelFailure}
            </Step>
          </WizardPanel>
          {flow.cancelError ? (
            cancelFooter
          ) : (
            <WizardFooter
              leading={
                (flow.auth?.methods?.length ?? 0) > 1 ? (
                  <Button
                    variant="ghost-muted"
                    size="sm"
                    disabled={flow.pending}
                    onClick={() => void flow.cancel()}
                  >
                    <T>Use another sign-in method</T>
                  </Button>
                ) : undefined
              }
            >
              {cancelButton}
            </WizardFooter>
          )}
        </AccountDialog>
      );
    case "cliMissing":
      return (
        <AccountDialog header={header} onClose={onClose}>
          <CliMissing
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            label={label}
            provider={provider}
            instanceId={instanceId}
            onClose={onClose}
          />
        </AccountDialog>
      );
    case "failed":
    case "signedOut":
      return (
        <AccountDialog header={header} onClose={onClose}>
          <WizardPanel>
            {view === "failed" ? (
              <Step
                icon={<CircleAlertIcon className="size-5 text-destructive" />}
                title={gt`Sign-in did not finish`}
                alert
              >
                <p>{signInError ?? flow.auth?.message}</p>
                {methods}
              </Step>
            ) : (
              <Step
                icon={<UserRoundIcon className="size-5 text-muted-foreground" />}
                title={gt`Not signed in`}
              >
                <p>
                  <T>The account is saved. Sign in now, or continue later from its card.</T>
                </p>
                {methods}
              </Step>
            )}
          </WizardPanel>
          <WizardFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              <T>Close</T>
            </Button>
            <Button size="sm" disabled={flow.pending} onClick={signIn}>
              {view === "failed" ? gt`Try again` : gt`Sign in`}
            </Button>
          </WizardFooter>
        </AccountDialog>
      );
    case "name":
      return (
        <AccountDialog header={header} onClose={onClose}>
          <WizardPanel>
            <form
              id="name-account"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) void finish(name.trim());
              }}
            >
              <Step
                icon={<UserRoundIcon className="size-5 text-muted-foreground" />}
                title={gt`Signed in. What should this account be called?`}
              >
                <p>{gt`${{ provider: label }} did not share an email address for it.`}</p>
                <Input
                  autoFocus
                  aria-label={gt`Account name`}
                  dir="auto"
                  size="sm"
                  value={name}
                  maxLength={80}
                  disabled={saving}
                  placeholder={gt`e.g. Personal or Work`}
                  onChange={(event) => setName(event.target.value)}
                />
                {roleField}
                {saveFailure}
              </Step>
            </form>
          </WizardPanel>
          <WizardFooter>
            <Button variant="outline" size="sm" disabled={saving} onClick={switchAccount}>
              <T>Use another account</T>
            </Button>
            <Button
              type="submit"
              form="name-account"
              size="sm"
              disabled={saving || name.trim().length === 0}
            >
              <T>Add account</T>
            </Button>
          </WizardFooter>
        </AccountDialog>
      );
    case "duplicate":
      return (
        <AccountDialog header={header} onClose={onClose}>
          <WizardPanel>
            <Step
              icon={<CircleAlertIcon className="size-5 text-warning" />}
              title={
                same?.sameWorkspace
                  ? gt`You already have this account`
                  : gt`You already have an account with this email`
              }
            >
              {account}
              <p>
                {same?.sameWorkspace
                  ? gt`It is the same account as “${{ name: resolveProviderInstanceDisplayName(same.provider) }}”.`
                  : same
                    ? gt`“${{ name: resolveProviderInstanceDisplayName(same.provider) }}” uses it too. Add it only if this is a different workspace.`
                    : null}
              </p>
              {roleField}
              {saveFailure}
            </Step>
          </WizardPanel>
          <WizardFooter>
            <Button variant="outline" size="sm" disabled={saving} onClick={finishWithEmail}>
              <T>Add anyway</T>
            </Button>
            <Button size="sm" disabled={saving} onClick={switchAccount}>
              <T>Use another account</T>
            </Button>
          </WizardFooter>
        </AccountDialog>
      );
    case "confirm":
      return (
        <AccountDialog header={header} onClose={onClose}>
          <WizardPanel>
            <Step
              icon={<UserRoundIcon className="size-5 text-muted-foreground" />}
              title={gt`Is this the right account?`}
            >
              {account}
              {roleField}
              {saveFailure}
            </Step>
          </WizardPanel>
          <WizardFooter>
            <Button variant="outline" size="sm" disabled={saving} onClick={switchAccount}>
              <T>Use another account</T>
            </Button>
            <Button size="sm" disabled={saving} onClick={finishWithEmail}>
              <T>Yes, add it</T>
            </Button>
          </WizardFooter>
        </AccountDialog>
      );
  }
}

function SignInMethodSelect({
  flow,
  value,
  onValueChange,
}: {
  readonly flow: ProviderAuthFlow;
  readonly value: string;
  readonly onValueChange: (methodId: string) => void;
}) {
  const gt = useGT();
  const methods = flow.auth?.methods ?? [];
  if (methods.length < 2) return null;
  // The first method is the one a sign-in without a choice uses.
  const selected = methods.find((method) => method.id === value) ?? methods[0]!;
  return (
    <Select value={selected.id} onValueChange={(next) => onValueChange(next ?? "")}>
      <SelectTrigger size="sm" aria-label={gt`Sign-in method`} className="w-full sm:w-56">
        <SelectValue>{selected.name}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {methods.map((method) => (
          <SelectItem key={method.id} value={method.id}>
            {method.name}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Runs the vendor's installer, as the account card and the Welcome page do. */
function CliMissing({
  environmentId,
  environmentLabel,
  label,
  provider,
  instanceId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly label: string;
  readonly provider: ServerProvider | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const target = { environmentId, input: { instanceId } };
  const quiet = { reportFailure: false, reportDefect: false };
  const installation = useEnvironmentQuery(serverEnvironment.providerInstallState(target), m).data;
  const startInstall = useAtomCommand(serverEnvironment.startProviderInstall, quiet);
  const cancelInstall = useAtomCommand(serverEnvironment.cancelProviderInstall, quiet);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, quiet);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installing =
    installation?.phase === "downloading" ||
    installation?.phase === "extracting" ||
    installation?.phase === "verifying";
  const canInstall = provider?.setup?.canInstall === true;
  const failure = error ?? (installation?.phase === "failed" ? installation.message : null);

  const install = async () => {
    setPending(true);
    setError(null);
    const result = canInstall
      ? await startInstall(target)
      : await refresh({ environmentId, input: { instanceId } });
    setPending(false);
    if (result._tag === "Success") return;
    const cause = squashAtomCommandFailure(result);
    setError(
      cause instanceof Error
        ? (thrownErrorMessage(cause, m) ?? cause.message)
        : gt`Provider setup failed. Try again.`,
    );
  };

  return (
    <>
      <WizardPanel>
        <Step
          icon={
            installing ? (
              <Spinner size="lg" tone="muted" />
            ) : (
              <DownloadIcon className="size-5 text-muted-foreground" />
            )
          }
          title={
            installing
              ? gt`Installing ${{ provider: label }}…`
              : gt`${{ provider: label }} is not installed`
          }
        >
          <p>
            {canInstall
              ? gt`Install it on ${{ environment: environmentLabel }}, then sign in. The new account is already saved.`
              : gt`Install it on ${{ environment: environmentLabel }} and check again. The new account is already saved.`}
          </p>
          {failure ? (
            <p role="alert" className="text-destructive">
              {failure}
            </p>
          ) : null}
        </Step>
      </WizardPanel>
      <WizardFooter>
        {installing && installation.operationId ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void cancelInstall({
                environmentId,
                input: { instanceId, operationId: installation.operationId! },
              })
            }
          >
            <T>Cancel installation</T>
          </Button>
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={onClose}>
              <T>Close</T>
            </Button>
            <Button size="sm" disabled={pending || installing} onClick={() => void install()}>
              {canInstall
                ? failure
                  ? gt`Retry installation`
                  : gt`Install ${{ name: label }}`
                : gt`Check again`}
            </Button>
          </>
        )}
      </WizardFooter>
    </>
  );
}
