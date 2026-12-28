import { useGT, useMessages } from "gt-react";

import { useBroadcastModeEnabled } from "../../hooks/useBroadcastMode";
import { formatBytes } from "../../lib/formatBytes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import type { FoundAccountRow } from "./foundAccounts.logic";
import { RedactedSensitiveText } from "./RedactedSensitiveText";

export function AccountEmail({ row }: { readonly row: FoundAccountRow }) {
  const gt = useGT();
  const broadcasting = useBroadcastModeEnabled();
  if (row.signIn === "signedIn") {
    if (row.email === null) return <span>{gt`Signed in, without an email`}</span>;
    return broadcasting ? (
      <span>{gt`The email is hidden in broadcast mode.`}</span>
    ) : (
      <RedactedSensitiveText
        value={row.email}
        identity={[row.account.id]}
        ariaLabel={gt`Toggle account email visibility`}
        revealTooltip={gt`Click to reveal email`}
        hideTooltip={gt`Click to hide email`}
        className="max-w-full truncate"
      />
    );
  }
  switch (row.signIn) {
    case "unchecked":
      return <span>{gt`Sign-in not checked`}</span>;
    case "checking":
      return <span>{gt`Checking who is signed in…`}</span>;
    case "signedOut":
      return <span>{gt`Not signed in`}</span>;
    case "cliMissing":
      return (
        <span>{gt`${{ provider: row.provider }} is not installed, so the email is unknown`}</span>
      );
    case "failed":
      return <span>{gt`${{ provider: row.provider }} did not say who is signed in`}</span>;
  }
}

export function AccountHistory({ row }: { readonly row: FoundAccountRow }) {
  const gt = useGT();
  const m = useMessages();
  const { problem, size, lastUsedAt } = row.account;
  if (problem === "unreadable") return <p>{gt`Concordia cannot open this folder.`}</p>;
  if (size === null) return <p>{gt`Measuring…`}</p>;
  const bytes = formatBytes(size.bytes);
  const used =
    lastUsedAt === null
      ? gt`No chats yet`
      : gt`Last used ${{ time: formatRelativeTimeLabel(lastUsedAt, undefined, m) }}`;
  return <p>{`${used} · ${size.complete ? bytes : gt`more than ${{ size: bytes }}`}`}</p>;
}

/** Repeats which account a question is about: several can have the same name. */
export function AccountIdentity({ row }: { readonly row: FoundAccountRow }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border/60 px-3 py-2 text-start text-xs">
      <ProviderInstanceIcon
        driverKind={row.account.driver}
        displayName={row.provider}
        iconClassName="size-4"
      />
      <div className="min-w-0 space-y-0.5">
        <p className="text-foreground">{row.name}</p>
        <AccountEmail row={row} />
        <AccountHistory row={row} />
      </div>
    </div>
  );
}
