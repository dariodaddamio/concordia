import type { DesktopUpdateState, EnvironmentId } from "@concordia/contracts";

import {
  getDesktopUpdateDownloadedVersion,
  resolveDesktopUpdateButtonAction,
} from "../desktopUpdate.logic";

/** The one update `/update` can start now. */
export type UpdateOffer =
  | { readonly kind: "install" | "download"; readonly version: string }
  | { readonly kind: "server"; readonly environmentId: EnvironmentId; readonly version: string };

/** The app's own update comes first: the server follows the app's version. */
export function resolveUpdateOffer(input: {
  readonly desktop: DesktopUpdateState | null;
  /** Set while the chat's server is behind the app and can be updated from here. */
  readonly server: { readonly environmentId: EnvironmentId; readonly version: string } | null;
}): UpdateOffer | null {
  const { desktop, server } = input;
  const action = desktop?.enabled ? resolveDesktopUpdateButtonAction(desktop) : "none";
  const version = desktop === null ? null : getDesktopUpdateDownloadedVersion(desktop);
  if (action !== "none" && version !== null) return { kind: action, version };
  if (server === null || desktop?.status === "downloading") return null;
  return { kind: "server", ...server };
}

/** Whether a yes to `asked` still counts: it does not carry over to another target or version. */
export function isSameUpdate(asked: UpdateOffer | null, offer: UpdateOffer | null): boolean {
  if (asked === null || offer === null) return false;
  return (
    asked.kind === offer.kind &&
    asked.version === offer.version &&
    (asked.kind !== "server" ||
      offer.kind !== "server" ||
      asked.environmentId === offer.environmentId)
  );
}
