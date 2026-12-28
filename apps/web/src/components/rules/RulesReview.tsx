import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderRulesReport,
} from "@concordia/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CircleAlertIcon, CircleCheckIcon, CircleMinusIcon, ShieldCheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useEnvironmentScope } from "../../state/session";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { WizardFooter, WizardPanel } from "../ui/wizard";
import { HookList } from "./HookList";
import {
  canReview,
  isNotEnforced,
  needsTrust,
  nextReview,
  rulesOf,
  rulesStateLabel,
} from "./rules.logic";
import { type AccountRules, useRulesReview } from "./useRulesReview";

const CLAUDE = "claudeAgent";

export interface RulesAccount {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly name: string;
}

/**
 * The body and footer of a window that sets up rules. One account gets the whole way: install,
 * look at the hooks, trust them, see what the provider says. Several get one look at each set of
 * hooks they share, then a line for each.
 */
export function RulesReview({
  environmentId,
  environmentLabel,
  accounts,
  skipLabel,
  onClose,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly accounts: ReadonlyArray<RulesAccount>;
  /** What leaving without rules is called here. */
  readonly skipLabel: string;
  readonly onClose: () => void;
  /** Shown above every step. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const review = useRulesReview(
    environmentId,
    accounts.map((account) => account.instanceId),
  );
  const [skipped, setSkipped] = useState<ReadonlySet<ProviderInstanceId>>(new Set());
  const busy = review.busy !== null;
  const nameOf = (instanceId: ProviderInstanceId) =>
    accounts.find((account) => account.instanceId === instanceId)?.name ?? String(instanceId);

  const known = accounts.map(({ instanceId }) => review.accounts.get(instanceId));
  const waiting = review.busy === "reading" && known.some((account) => !account?.report);
  const reports = known.flatMap((account) => (account?.report ? [account.report] : []));
  const group = waiting ? [] : nextReview(reports, skipped);
  const skipButton = (
    <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>
      {skipLabel}
    </Button>
  );

  if (!canManage) {
    return (
      <>
        <WizardPanel>
          {children}
          <Heading icon={<CircleAlertIcon className="size-5 text-warning" />}>
            <T>This session cannot change accounts</T>
          </Heading>
          <Text>
            <T>Ask someone who manages the providers on this device to review the rules.</T>
          </Text>
        </WizardPanel>
        <WizardFooter>{skipButton}</WizardFooter>
      </>
    );
  }

  if (waiting) {
    return (
      <>
        <WizardPanel>
          {children}
          <Heading icon={<Spinner size="lg" tone="muted" />}>
            <T>Checking the rules…</T>
          </Heading>
          <Text>
            <T>Concordia asks each provider which hooks it knows and whether it runs them.</T>
          </Text>
        </WizardPanel>
        <WizardFooter>
          <Button variant="outline" size="sm" onClick={onClose}>
            {skipLabel}
          </Button>
        </WizardFooter>
      </>
    );
  }

  const [first] = group;
  if (first !== undefined) {
    const driver = accounts.find((account) => account.instanceId === first.instanceId)?.driver;
    const label = providerLabel(driver);
    const changed = rulesOf(first).some((hook) => hook.trust === "changed");
    const notes = group.flatMap(({ instanceId }) => {
      const account = review.accounts.get(instanceId);
      return account ? [{ instanceId, account }] : [];
    });
    return (
      <>
        <WizardPanel key={review.round}>
          {children}
          <Heading icon={<ShieldCheckIcon className="size-5 text-warning" />}>
            {changed ? gt`The rules changed` : gt`Look at the rules before they run`}
          </Heading>
          <Text>
            <p>
              {changed
                ? gt`${{ provider: label }} skips a changed hook until you trust it again. On ${{ device: environmentLabel }}, each one runs its command with your permissions.`
                : gt`${{ provider: label }} skips a hook until you trust it. On ${{ device: environmentLabel }}, each one runs its command with your permissions.`}
            </p>
            {notes.map(({ instanceId, account }) => (
              <ReviewNote
                key={instanceId}
                account={account}
                label={label}
                name={accounts.length > 1 ? nameOf(instanceId) : null}
              />
            ))}
          </Text>
          <RulesHooks reports={group} nameOf={accounts.length > 1 ? nameOf : undefined} />
          {accounts.length === 1 ? (
            <OtherHooks report={first} busy={busy} label={label} onTrust={review.trust} />
          ) : null}
        </WizardPanel>
        <WizardFooter>
          {accounts.length === 1 ? (
            skipButton
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                setSkipped((current) => {
                  const next = new Set(current);
                  for (const { instanceId } of group) next.add(instanceId);
                  return next;
                })
              }
            >
              <T context="leave these accounts without rules for now">Skip these</T>
            </Button>
          )}
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void review.trust(
                "rules",
                group.map((report) => ({
                  instanceId: report.instanceId,
                  hooks: rulesOf(report).filter(needsTrust),
                })),
              )
            }
          >
            {review.busy === "trusting" ? <Spinner /> : null}
            <T>Trust these hooks</T>
          </Button>
        </WizardFooter>
      </>
    );
  }

  const [only] = accounts;
  if (accounts.length === 1 && only !== undefined) {
    return (
      <SingleAccount
        account={only}
        rules={known[0]}
        environmentLabel={environmentLabel}
        busy={review.busy}
        skipButton={skipButton}
        onRead={() => void review.read()}
        onInstall={() => void review.install(only.instanceId)}
        onTrust={review.trust}
        onClose={onClose}
      >
        {children}
      </SingleAccount>
    );
  }

  const unsettled = known.some((account) => !account?.report || canReview(account.report));
  return (
    <>
      <WizardPanel>
        {children}
        <Heading
          icon={
            known.every((account) => account?.report?.state === "on" && account.error === null) ? (
              <CircleCheckIcon className="size-5 text-success" />
            ) : (
              <CircleAlertIcon className="size-5 text-warning" />
            )
          }
        >
          {known.every((account) => account?.report?.state === "on" && account.error === null)
            ? gt`Rules are on in all these accounts`
            : gt`Some accounts still need you`}
        </Heading>
        <ul className="mt-3 divide-y divide-border/60 rounded-lg border border-border/60 bg-card">
          {accounts.map((account, index) => (
            <SummaryRow key={account.instanceId} account={account} rules={known[index]} />
          ))}
        </ul>
      </WizardPanel>
      <WizardFooter>
        {unsettled ? (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setSkipped(new Set());
              void review.read();
            }}
          >
            <T>Check again</T>
          </Button>
        ) : null}
        <Button size="sm" disabled={busy} onClick={onClose}>
          <T>Done</T>
        </Button>
      </WizardFooter>
    </>
  );
}

const providerLabel = (driver: ProviderDriverKind | undefined) =>
  driver === undefined ? "" : (providerClients.get(driver)?.label ?? String(driver));

function SingleAccount({
  account,
  rules,
  environmentLabel,
  busy,
  skipButton,
  onRead,
  onInstall,
  onTrust,
  onClose,
  children,
}: {
  readonly account: RulesAccount;
  readonly rules: AccountRules | undefined;
  readonly environmentLabel: string;
  readonly busy: "reading" | "installing" | "trusting" | null;
  readonly skipButton: ReactNode;
  readonly onRead: () => void;
  readonly onInstall: () => void;
  readonly onTrust: ReturnType<typeof useRulesReview>["trust"];
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const label = providerLabel(account.driver);
  const report = rules?.report ?? null;
  const error = rules?.error ? <Failure>{rules.error}</Failure> : null;
  const readAgain = (
    <Button size="sm" disabled={busy !== null} onClick={onRead}>
      {busy === "reading" ? <Spinner /> : null}
      <T>Check again</T>
    </Button>
  );
  if (report === null) {
    return (
      <>
        <WizardPanel>
          {children}
          <Heading alert icon={<CircleAlertIcon className="size-5 text-destructive" />}>
            <T>The rules could not be checked</T>
          </Heading>
          <Text>{error}</Text>
        </WizardPanel>
        <WizardFooter>
          {skipButton}
          {readAgain}
        </WizardFooter>
      </>
    );
  }

  const hasRules = rulesOf(report).length > 0;
  const warnings =
    report.warnings.length > 0 ? (
      <ul className="space-y-1 text-xs">
        {report.warnings.map((warning) => (
          <li key={warning} dir="auto" className="select-text">
            {warning}
          </li>
        ))}
      </ul>
    ) : null;
  const hooks = (
    <>
      {hasRules ? <RulesHooks reports={[report]} /> : null}
      <OtherHooks report={report} busy={busy !== null} label={label} onTrust={onTrust} />
    </>
  );

  if (!report.program.installed) {
    return (
      <>
        <WizardPanel>
          {children}
          <Heading icon={<CircleMinusIcon className="size-5 text-muted-foreground" />}>
            {gt`${{ rules: report.program.name }} is not installed on ${{ device: environmentLabel }}`}
          </Heading>
          <Text>
            <p>
              {isNotEnforced(report.state)
                ? gt`This account has ${{ rules: report.program.name }}'s hooks, but they call a program that is not there. So no rule is enforced.`
                : gt`${{ rules: report.program.name }} holds the rules your agents follow. Install it on that device, then check again. You can also do this later from the account's card.`}
            </p>
            {error}
          </Text>
          {hooks}
        </WizardPanel>
        <WizardFooter>
          {skipButton}
          {readAgain}
        </WizardFooter>
      </>
    );
  }

  if (report.state === "none" || report.state === "incomplete") {
    const missing = report.state === "incomplete";
    return (
      <>
        <WizardPanel>
          {children}
          <Heading icon={<ShieldCheckIcon className="size-5 text-muted-foreground" />}>
            {missing ? gt`Some rules are missing` : gt`Turn on rules for this account`}
          </Heading>
          <Text>
            <p>
              {missing
                ? rulesOf(report).some((hook) => hook.async)
                  ? gt`Some of ${{ rules: report.program.name }}'s hooks are set to run in the background here, so they cannot block anything. Turn on rules again to put them back.`
                  : gt`This account does not have all the hooks of the installed ${{ rules: report.program.name }}. Turn on rules again to add them.`
                : gt`${{ rules: report.program.name }} writes its hooks into this account's folder on ${{ device: environmentLabel }}. Your other accounts stay as they are.`}
            </p>
            <p>
              {report.asksForTrust
                ? gt`Then you see every hook, and ${{ provider: label }} runs them only if you trust them.`
                : gt`${{ provider: label }} runs the hooks in its settings right away. It has no step to trust them. ${{ rules: report.program.name }} also adds its skills and turns off credit lines in commits.`}
            </p>
            {error}
            {warnings}
          </Text>
          {hooks}
        </WizardPanel>
        <WizardFooter>
          {skipButton}
          <Button size="sm" disabled={busy !== null} onClick={onInstall}>
            {busy === "installing" ? <Spinner /> : null}
            <T>Turn on rules</T>
          </Button>
        </WizardFooter>
      </>
    );
  }

  if (report.state === "on") {
    return (
      <>
        <WizardPanel>
          {children}
          <Heading icon={<CircleCheckIcon className="size-5 text-success" />}>
            <T>Rules are on</T>
          </Heading>
          <Text>
            <p>
              {report.asksForTrust
                ? gt`${{ provider: label }} reports every one of ${{ rules: report.program.name }}'s hooks as trusted. A chat that is working right now follows them from your next message.`
                : gt`${{ provider: label }} runs the hooks in its settings without asking, so there is nothing to trust. This also means that a changed hook runs without asking you.`}
            </p>
            {error}
            {warnings}
          </Text>
          {hooks}
        </WizardPanel>
        <WizardFooter>
          <Button size="sm" onClick={onClose}>
            <T>Done</T>
          </Button>
        </WizardFooter>
      </>
    );
  }

  return (
    <>
      <WizardPanel>
        {children}
        <Heading icon={<CircleAlertIcon className="size-5 text-warning" />}>
          {rulesStateLabel(report.state, m)}
        </Heading>
        <Text>
          <p>
            {report.unlisted === "outdated"
              ? gt`This version of ${{ provider: label }} cannot show its hooks, so Concordia cannot tell whether the rules run. Update ${{ provider: label }}, then check again.`
              : report.unlisted === "failed"
                ? gt`${{ provider: label }} did not answer, so Concordia cannot tell whether the rules run.`
                : report.state === "off"
                  ? account.driver === CLAUDE
                    ? gt`${{ rules: report.program.name }}'s hooks are in this account, but hooks are turned off in Claude Code's settings. Remove "disableAllHooks" there, or ask who manages this device.`
                    : gt`${{ rules: report.program.name }}'s hooks are in this account, but ${{ provider: label }} does not run them. Turn hooks on in its settings or with /hooks in a terminal.`
                  : report.state === "partial"
                    ? gt`${{ provider: label }} does not run the hooks marked as off. Turn them on with /hooks in a terminal.`
                    : gt`${{ rules: report.program.name }} could not say whether all of its hooks are in this account.`}
          </p>
          {error}
          {warnings}
        </Text>
        {hooks}
      </WizardPanel>
      <WizardFooter>
        {skipButton}
        {readAgain}
      </WizardFooter>
    </>
  );
}

/** The hooks these accounts share, waiting ones first, and the file of each account. */
function RulesHooks({
  reports,
  nameOf,
}: {
  readonly reports: ReadonlyArray<ProviderRulesReport>;
  readonly nameOf?: ((instanceId: ProviderInstanceId) => string) | undefined;
}) {
  const gt = useGT();
  const [first] = reports;
  if (first === undefined) return null;
  const hooks = rulesOf(first);
  const program = first.program.name;
  return (
    <Section
      title={gt`${{ rules: program }}'s hooks`}
      description={
        <ul className="space-y-0.5">
          {hooks.some((hook) => hook.command.includes("lock hook ")) ? (
            <li>{gt`${{ rules: program }} also installs the hooks that call Lock.`}</li>
          ) : null}
          {reports.map((report) => (
            <li key={report.instanceId}>
              {nameOf ? (
                <span className="font-medium text-foreground">{nameOf(report.instanceId)}: </span>
              ) : null}
              <span dir="ltr" className="font-mono select-text">
                {[...new Set(rulesOf(report).map((hook) => hook.file))].join(", ")}
              </span>
            </li>
          ))}
        </ul>
      }
    >
      <HookList
        hooks={[...hooks.filter(needsTrust), ...hooks.filter((hook) => !needsTrust(hook))]}
        showFile={false}
      />
    </Section>
  );
}

/** Hooks the rules program did not write: listed so nothing runs unseen, and trusted only one at a time. */
function OtherHooks({
  report,
  busy,
  label,
  onTrust,
}: {
  readonly report: ProviderRulesReport;
  readonly busy: boolean;
  readonly label: string;
  readonly onTrust: ReturnType<typeof useRulesReview>["trust"];
}) {
  const gt = useGT();
  const others = report.hooks.filter((hook) => hook.owner === "other");
  if (others.length === 0) return null;
  return (
    <Section
      title={gt`Other hooks in this account`}
      description={
        others.some(needsTrust)
          ? gt`These are not from ${{ rules: report.program.name }}. Trusting ${{ rules: report.program.name }}'s hooks leaves them as they are.`
          : gt`These are not from ${{ rules: report.program.name }}.`
      }
    >
      <HookList
        hooks={others}
        showFile
        trustOne={{
          label: gt`Let ${{ provider: label }} run this one`,
          disabled: busy,
          onTrust: (hook) =>
            void onTrust("other", [{ instanceId: report.instanceId, hooks: [hook] }]),
        }}
      />
    </Section>
  );
}

function ReviewNote({
  account,
  label,
  name,
}: {
  readonly account: AccountRules;
  readonly label: string;
  readonly name: string | null;
}) {
  const gt = useGT();
  const text =
    account.error ??
    (account.notice === "changed"
      ? gt`The hooks changed while you were looking, so nothing was accepted. This is how they are now.`
      : account.notice === "unconfirmed"
        ? gt`${{ provider: label }} does not report these hooks as trusted yet. Try again, or use /hooks in a terminal.`
        : null);
  if (text === null) return null;
  return <Failure>{name === null ? text : `${name}: ${text}`}</Failure>;
}

function SummaryRow({
  account,
  rules,
}: {
  readonly account: RulesAccount;
  readonly rules: AccountRules | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const state = rules?.report?.state;
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5 text-sm">
      <span aria-hidden className="flex h-5 items-center">
        {state === "on" && !rules?.error ? (
          <CircleCheckIcon className="size-4 text-success" />
        ) : (
          <CircleAlertIcon className="size-4 text-warning" />
        )}
      </span>
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="font-medium text-foreground">{account.name}</p>
        <p className="text-muted-foreground">
          {rules?.error ??
            (rules?.report && !rules.report.program.installed
              ? gt`${{ rules: rules.report.program.name }} is not installed`
              : rulesStateLabel(state ?? "unknown", m))}
        </p>
      </div>
    </li>
  );
}

function Heading({
  icon,
  alert = false,
  children,
}: {
  readonly icon: ReactNode;
  readonly alert?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span aria-hidden className="flex h-6 shrink-0 items-center">
        {icon}
      </span>
      <h3
        role={alert ? "alert" : "status"}
        className="min-w-0 text-base font-medium text-foreground [overflow-wrap:anywhere]"
      >
        {children}
      </h3>
    </div>
  );
}

function Text({ children }: { readonly children: ReactNode }) {
  return (
    <div className="mt-1.5 space-y-2 ps-8 text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {children}
    </div>
  );
}

function Failure({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="text-destructive-foreground">
      {children}
    </p>
  );
}

function Section({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="mt-5">
      <h4 className="text-sm font-medium text-foreground">{title}</h4>
      {description ? (
        <div className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {description}
        </div>
      ) : null}
      <div className="mt-2">{children}</div>
    </section>
  );
}
