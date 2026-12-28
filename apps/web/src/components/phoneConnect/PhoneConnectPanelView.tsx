import type { AuthAccessSnapshot, AuthGrantScope, EnvironmentId } from "@concordia/contracts";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useEffect, useRef } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";
import { formatExpiresInLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { QRCodeSvg } from "../ui/qr-code";
import type { PhoneAddress } from "./phoneConnect.logic";
import { ensurePhoneLink, updatePhoneLink, usePhoneLinkStore } from "./phoneConnectStore";

/** Mounting this is what asks for a link. */
export function PhoneConnectPanelView({
  environmentId,
  scopes,
  address,
  addressPending,
  access: snapshot,
  accessPending,
  deviceLabel,
  create,
  unreachable,
}: {
  readonly environmentId: EnvironmentId;
  readonly scopes: ReadonlyArray<AuthGrantScope>;
  readonly address: PhoneAddress | null;
  readonly addressPending: boolean;
  /** Links and sessions on the server, or null where this client cannot list them. */
  readonly access: AuthAccessSnapshot | null;
  readonly accessPending: boolean;
  readonly deviceLabel: string;
  readonly create: Parameters<typeof ensurePhoneLink>[0]["create"];
  /** Shown instead of a code while no phone can reach this server. */
  readonly unreachable: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowSecond();

  const stored = usePhoneLinkStore((state) => state.link);
  const failed = usePhoneLinkStore((state) => state.failed);
  const link = stored?.environmentId === environmentId ? stored : null;

  const createLink = () => {
    void ensurePhoneLink({
      environmentId,
      label: deviceLabel,
      scopes,
      earlierSessionIds: new Set(
        snapshot?.clientSessions
          .filter(({ client }) => client.label === deviceLabel)
          .map((session) => session.sessionId),
      ),
      create,
    });
  };

  // One request for each opening; an expired or spent code waits for the button.
  const asked = useRef(false);
  const ready = address !== null && !accessPending;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the server for a link once the open popover knows an address
  useEffect(() => {
    if (!ready || asked.current) return;
    asked.current = true;
    createLink();
  });

  const listed = link !== null && snapshot?.pairingLinks.some(({ id }) => id === link.id) === true;
  const gone = link !== null && snapshot !== null && !listed;
  const connected =
    gone &&
    snapshot.clientSessions.some(
      ({ client, sessionId }) =>
        client.label === link.label && !link.earlierSessionIds.has(sessionId),
    );
  const revoked = gone && !connected && link.listed;
  const linkId = link?.id;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- remembers past this popover what the server said about the link
  useEffect(() => {
    if (linkId === undefined) return;
    if (listed) updatePhoneLink(linkId, { listed: true });
    if (connected || revoked) updatePhoneLink(linkId, { spent: true });
  }, [linkId, listed, connected, revoked]);

  const newCodeButton = (
    <Button size="sm" variant="outline" onClick={createLink}>
      <T>New code</T>
    </Button>
  );

  if (connected) {
    return (
      <Panel>
        <p role="status">
          <T>Your phone is connected.</T>
        </p>
      </Panel>
    );
  }
  if (addressPending) {
    return (
      <Panel>
        <p className="text-muted-foreground">
          <T>Loading…</T>
        </p>
      </Panel>
    );
  }
  if (address === null) return unreachable;
  if (link === null) {
    return (
      <Panel>
        {failed ? (
          <>
            <p role="alert">{gt`Could not create pairing URL`}</p>
            <Button size="sm" variant="outline" onClick={createLink}>
              <T>Try again</T>
            </Button>
          </>
        ) : (
          <p className="text-muted-foreground">
            <T>Loading…</T>
          </p>
        )}
      </Panel>
    );
  }
  if (revoked || link.spent) {
    return (
      <Panel>
        <p role="status">
          <T>This code can't be used anymore.</T>
        </p>
        {newCodeButton}
      </Panel>
    );
  }
  const expiresAt = new Date(link.expiresAtMs).toISOString();
  const remainingMs = link.expiresAtMs - nowMs;
  if (remainingMs <= 0) {
    return (
      <Panel>
        <p role="status">{formatExpiresInLabel(expiresAt, nowMs, m)}</p>
        {newCodeButton}
      </Panel>
    );
  }
  // Whole minutes until the last one, so the line changes once a minute. The clock is floored
  // to the second, which would otherwise show a fresh five-minute code as six.
  const remainingSeconds = Math.floor(remainingMs / 1000);
  const shownNowMs =
    remainingSeconds > 60 ? link.expiresAtMs - Math.ceil(remainingSeconds / 60) * 60_000 : nowMs;
  return (
    <Panel>
      <div className="rounded-xl bg-white p-3">
        <QRCodeSvg
          value={address.pairingUrl(link.credential)}
          size={248}
          level="M"
          marginSize={1}
          title={gt`QR code to open Concordia on your phone`}
        />
      </div>
      <p>
        <T>Scan this with your phone's camera.</T>
      </p>
      {address.needsTailscale ? (
        <p className="text-xs text-muted-foreground">
          <T>Your phone needs Tailscale switched on.</T>
        </p>
      ) : null}
      {address.needsSameNetwork ? (
        <p className="text-xs text-muted-foreground">
          <T>Your phone has to be on the same Wi-Fi as this computer.</T>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatExpiresInLabel(expiresAt, shownNowMs, m)}
      </p>
    </Panel>
  );
}

function Panel({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-col items-center gap-2 text-center text-sm">{children}</div>;
}
