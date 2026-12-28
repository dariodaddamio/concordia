import { msg, useGT } from "gt-react";
import type { ReactNode } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import type { PhoneSetupChoice, PhoneSetupOwner, PhoneSetupScreen } from "./phoneConnect.logic";
import type { PhoneRoute } from "./phoneConnectStore";

const TAILSCALE_DOWNLOAD_URL = "https://tailscale.com/download";
const TAILSCALE_HTTPS_URL = "https://tailscale.com/docs/how-to/set-up-https-certificates";
const TAILSCALE_OPERATOR_URL =
  "https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission";
const OPERATOR_COMMAND = "sudo tailscale set --operator=$USER";
const PAIR_COMMAND = "concordia pair --tailscale";
const LAN_COMMAND = "concordia serve --lan";

/** One step towards an address a phone can open, on the computer that can change it. */
export function PhoneSetupView({
  screen,
  canLookForTailscale,
  step,
  waiting,
  checking,
  unchanged,
  failure,
  onChoose,
  onSetUp,
  onCheckAgain,
  onOpenSettings,
}: {
  readonly screen: PhoneSetupScreen;
  /** False on macOS before Tailscale HTTPS is on: looking would ask for a permission. */
  readonly canLookForTailscale: boolean;
  readonly step: "idle" | "asking" | "restarting";
  /** The app just restarted and the address may still come. */
  readonly waiting: boolean;
  readonly checking: boolean;
  /** The last check found the same as before. */
  readonly unchanged: boolean;
  readonly failure: { readonly title: string; readonly detail: string | null } | null;
  readonly onChoose: (choice: PhoneSetupChoice) => void;
  readonly onSetUp: (route: PhoneRoute) => void;
  readonly onCheckAgain: () => void;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  if (step === "restarting") {
    return (
      <Setup>
        <Busy>{gt`Concordia restarts and then shows the code here.`}</Busy>
      </Setup>
    );
  }
  if (waiting) {
    return (
      <Setup>
        <Busy>{gt`Waiting for the address from Tailscale. The first time can take a minute.`}</Busy>
      </Setup>
    );
  }

  const failed = failure ? (
    <div role="alert" className="text-error-foreground">
      <p>{failure.title}</p>
      {failure.detail ? <p className="text-xs wrap-anywhere">{failure.detail}</p> : null}
    </div>
  ) : null;
  const restartNote = (
    <p className="text-xs text-muted-foreground">
      {gt`Concordia restarts and then shows the code here. If chats are still working, it first asks whether to wait for them or cut them off.`}
    </p>
  );
  const setUpButton = (route: PhoneRoute, label: string) => (
    <Button size="sm" disabled={step === "asking"} onClick={() => onSetUp(route)}>
      {label}
    </Button>
  );
  const checkButton = (
    <Button size="sm" disabled={checking} onClick={onCheckAgain}>
      {checking ? <Spinner size="sm" /> : null}
      {gt`Check again`}
    </Button>
  );
  const checked = (
    <p role="status" className="text-xs text-muted-foreground empty:hidden">
      {unchanged ? gt`Checked just now. Nothing has changed yet.` : null}
    </p>
  );
  const backButton = (
    <Button size="sm" variant="ghost" onClick={() => onChoose("start")}>
      {gt({ context: "verb, returns to the previous step" })`Back`}
    </Button>
  );
  const wifiButton = (
    <Button size="sm" variant="ghost" onClick={() => onChoose("network")}>
      {gt`Same Wi-Fi instead`}
    </Button>
  );
  const problem = (children: ReactNode) => (
    <Setup>
      {failed}
      {children}
      {checked}
      <Actions>
        {checkButton}
        {wifiButton}
      </Actions>
    </Setup>
  );

  switch (screen) {
    case "tailscale-ready":
      return (
        <Setup>
          {failed}
          <p>
            {gt`Tailscale runs on this computer. Concordia can use it to give your phone a secure address that works from anywhere.`}
          </p>
          {restartNote}
          <Actions>
            {setUpButton("tailscale", gt`Set up and restart`)}
            {wifiButton}
          </Actions>
        </Setup>
      );
    case "choose":
      return (
        <Setup>
          {failed}
          <p>{gt`Your phone can't reach this computer yet. Where do you want to use it?`}</p>
          <div className="flex flex-col items-start gap-1">
            <Button size="sm" onClick={() => onChoose("tailscale")}>
              {gt`From anywhere`}
            </Button>
            <p className="text-xs text-muted-foreground">
              {gt`At home and on the go, over a secure address. Needs the Tailscale app on both devices.`}
            </p>
          </div>
          <div className="flex flex-col items-start gap-1">
            <Button size="sm" variant="outline" onClick={() => onChoose("network")}>
              {gt`Same Wi-Fi`}
            </Button>
            <p className="text-xs text-muted-foreground">
              {gt`Only at home. Nothing to install, but some things don't work.`}
            </p>
          </div>
        </Setup>
      );
    case "network":
      return (
        <Setup>
          {failed}
          <p>{gt`Your phone reaches Concordia only while it is on the same Wi-Fi as this computer.`}</p>
          <p>
            {gt`The address is plain http, so the connection is not encrypted. Dictation and notifications don't work on the phone, and Add to Home Screen may only save a bookmark.`}
          </p>
          {restartNote}
          <Actions>
            {setUpButton("network", gt`Turn on and restart`)}
            {backButton}
          </Actions>
        </Setup>
      );
    case "install-tailscale":
      return (
        <Setup>
          {failed}
          <ol className="flex list-decimal flex-col gap-1.5 pl-5">
            <li>
              <ExternalLink href={TAILSCALE_DOWNLOAD_URL}>
                {gt`Get Tailscale on this computer`}
              </ExternalLink>
            </li>
            <li>{gt`Open it and sign in.`}</li>
            <li>{gt`Get Tailscale on your phone and sign in with the same account.`}</li>
          </ol>
          {canLookForTailscale ? checked : restartNote}
          <Actions>
            {canLookForTailscale ? checkButton : setUpButton("tailscale", gt`Set up and restart`)}
            {backButton}
          </Actions>
        </Setup>
      );
    case "not-connected":
      return problem(
        <p>
          {gt`Tailscale is on this computer, but not connected. Open Tailscale, sign in and switch it on.`}
        </p>,
      );
    case "unreadable":
      return problem(
        <p>{gt`Tailscale did not tell Concordia whether it is connected. Open Tailscale and look.`}</p>,
      );
    case "no-dns-name":
      return problem(
        <p>
          {gt`This computer has no MagicDNS name in Tailscale. Turn on MagicDNS and HTTPS certificates for your Tailscale network.`}{" "}
          <ExternalLink href={TAILSCALE_HTTPS_URL}>{gt`Show me how`}</ExternalLink>
        </p>,
      );
    case "https-off":
      return problem(
        <p>
          {gt`HTTPS certificates are off in your Tailscale network. Turn them on, so your phone gets a secure address.`}{" "}
          <ExternalLink href={TAILSCALE_HTTPS_URL}>{gt`Show me how`}</ExternalLink>
        </p>,
      );
    case "no-operator":
      return problem(
        <>
          <p>
            {gt`Your Linux user may not change Tailscale's settings. Run this once in a terminal:`}
          </p>
          <CommandLine command={OPERATOR_COMMAND} />
          <p className="text-xs">
            <ExternalLink href={TAILSCALE_OPERATOR_URL}>{gt`What this does`}</ExternalLink>
          </p>
        </>,
      );
    case "tailscale-no-answer":
      return (
        <Setup>
          {failed}
          <p>
            {gt`Tailscale HTTPS is on, but its address does not answer yet. The first time can take a minute.`}
          </p>
          {checked}
          <Actions>
            {checkButton}
            <Button
              size="sm"
              variant="ghost"
              disabled={step === "asking"}
              onClick={() => onSetUp("tailscale")}
            >
              {gt`Restart and try again`}
            </Button>
            <SettingsLink onClick={onOpenSettings} />
          </Actions>
        </Setup>
      );
  }
}

/** Says who can open this server for a phone, where this client cannot. */
export function PhoneSetupElsewhereView({
  owner,
  managedDenial,
  onCheckAgain,
  onOpenSettings,
}: {
  readonly owner: PhoneSetupOwner;
  readonly managedDenial: string | undefined;
  readonly onCheckAgain: () => void;
  readonly onOpenSettings: () => void;
}) {
  const gt = useGT();
  const content = () => {
    switch (owner) {
      case "administrator":
        return (
          <>
            <p>{managedDenial}</p>
            <p>{gt`Only your administrator can change this, in the managed policy on this computer.`}</p>
          </>
        );
      case "desktop-app":
        return (
          <p>
            {gt`The Concordia desktop app runs this server. Open the app on that computer and press the phone button there.`}
          </p>
        );
      case "someone-allowed":
        return (
          <>
            <p>
              {gt`This connection may not change how the computer is reached. Someone who looks after the computer can run this in a terminal there. It needs Tailscale and prints a code for your phone:`}
            </p>
            <CommandLine command={PAIR_COMMAND} />
          </>
        );
      case "command-line":
        return (
          <>
            <p>
              {gt`This server was started without the desktop app, so a terminal on its computer opens it for your phone. This needs Tailscale and prints a code:`}
            </p>
            <CommandLine command={PAIR_COMMAND} />
            <p>{gt`Only for the same Wi-Fi: stop the server and start it again with`}</p>
            <CommandLine command={LAN_COMMAND} />
          </>
        );
    }
  };
  return (
    <Setup>
      {content()}
      <Actions>
        <Button size="sm" onClick={onCheckAgain}>
          {gt`Check again`}
        </Button>
        <SettingsLink onClick={onOpenSettings} />
      </Actions>
    </Setup>
  );
}

export function PhoneSetupLoadingView({
  error,
  onRetry,
}: {
  readonly error: string | null;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  if (error === null) {
    return (
      <Setup>
        <Busy>{gt`Looking for a way to reach this computer…`}</Busy>
      </Setup>
    );
  }
  return (
    <Setup>
      <div role="alert">
        <p>{gt`Could not find out how this computer is reached.`}</p>
        <p className="text-xs text-muted-foreground wrap-anywhere">{error}</p>
      </div>
      <Actions>
        <Button size="sm" onClick={onRetry}>
          {gt`Try again`}
        </Button>
      </Actions>
    </Setup>
  );
}

function Setup({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-col gap-3 text-sm">{children}</div>;
}

function Actions({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

function Busy({ children }: { readonly children: ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 text-muted-foreground">
      <Spinner size="sm" className="mt-0.5 shrink-0" />
      {children}
    </p>
  );
}

function SettingsLink({ onClick }: { readonly onClick: () => void }) {
  const gt = useGT();
  return (
    <Button size="sm" variant="ghost-muted" onClick={onClick}>
      {gt`Open settings`}
    </Button>
  );
}

function ExternalLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-4">
      {children}
    </a>
  );
}

function CommandLine({ command }: { readonly command: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "command",
      unavailableMessage: msg("Clipboard API is unavailable while copying command."),
      failureMessage: msg("Failed to copy command to the clipboard."),
    },
  });
  return (
    <div className="flex items-center justify-between gap-2">
      <code dir="ltr" className="min-w-0 text-xs wrap-anywhere">
        {command}
      </code>
      <Button size="xs" variant="outline" onClick={() => copyToClipboard(command, undefined)}>
        {isCopied ? gt`Copied` : gt({ context: "verb, copies a command" })`Copy`}
      </Button>
    </div>
  );
}
