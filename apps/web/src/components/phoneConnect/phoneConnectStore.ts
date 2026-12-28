import type {
  AuthGrantScope,
  AuthPairingCredentialResult,
  EnvironmentId,
} from "@concordia/contracts";
import { create } from "zustand";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "../../hooks/useLocalStorage";
import { createHeaderPopoverStore } from "../../lib/headerPopoverStore";

const buttons = createHeaderPopoverStore();

export const usePhoneConnectButtonStore = buttons.useStore;
export const setPhoneConnectOpen = buttons.setOpen;
export const registerPhoneConnectButton = buttons.register;
export const togglePhoneConnect = buttons.toggle;

const RESUME_KEY = "concordia:phone-connect-resume:v1";
/** A restart that takes longer than this was not the one the popover asked for. */
const RESUME_WINDOW_MS = 10 * 60_000;

export type PhoneRoute = "network" | "tailscale";

export const usePhoneSetupStore = create<{
  /** The app came back from what the popover started, so the popover opens again by itself. */
  readonly resumed: boolean;
  readonly step: "idle" | "asking" | "restarting";
  readonly failure: { readonly route: PhoneRoute; readonly error: unknown } | null;
}>(() => ({ resumed: false, step: "idle", failure: null }));

function forgetResume(): void {
  try {
    removeLocalStorageItem(RESUME_KEY);
  } catch {
    // Without storage there is nothing to forget.
  }
}

/** Makes the popover open by itself after the page or the app starts again. */
export function resumePhoneConnectAfterStart(): void {
  try {
    setLocalStorageItem(RESUME_KEY, Date.now(), Schema.Number);
  } catch {
    // Without storage the person opens the popover again.
  }
}

/** Reads what the last run left, once, so a later start does not open the popover again. */
export function takePhoneConnectResume(): void {
  let leftAt: number | null = null;
  try {
    leftAt = getLocalStorageItem(RESUME_KEY, Schema.Number);
  } catch {
    // An unreadable note counts as none.
  }
  if (leftAt === null) return;
  forgetResume();
  usePhoneSetupStore.setState({ resumed: Date.now() - leftAt < RESUME_WINDOW_MS });
}

takePhoneConnectResume();

/** The person closed the popover: it neither opens by itself nor keeps saying it restarts. */
export function leavePhoneSetup(): void {
  usePhoneSetupStore.setState((state) => ({
    resumed: false,
    step: state.step === "restarting" ? "idle" : state.step,
  }));
}

/**
 * Changes how this computer is reached, which restarts the app. `ask` resolves to false when the
 * person wants no restart now. Resolves to whether the change failed.
 */
export async function startPhoneSetup(input: {
  readonly route: PhoneRoute;
  readonly ask: () => Promise<boolean>;
  readonly apply: () => Promise<unknown>;
}): Promise<"restarting" | "kept" | "failed"> {
  if (usePhoneSetupStore.getState().step !== "idle") return "kept";
  usePhoneSetupStore.setState({ step: "asking", failure: null });
  if (!(await input.ask())) {
    usePhoneSetupStore.setState({ step: "idle" });
    return "kept";
  }
  // Written first: the app can be gone before the answer arrives.
  resumePhoneConnectAfterStart();
  usePhoneSetupStore.setState({ step: "restarting" });
  try {
    await input.apply();
    return "restarting";
  } catch (error) {
    forgetResume();
    usePhoneSetupStore.setState({ step: "idle", failure: { route: input.route, error } });
    return "failed";
  }
}

/** The pairing link this button made. In memory only: the credential must not reach storage. */
export interface PhoneLink {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly credential: string;
  readonly label: string;
  readonly expiresAtMs: number;
  /** Sessions that already carried the label, so a new one means this code was used. */
  readonly earlierSessionIds: ReadonlySet<string>;
  /** The server has listed the link, so its absence now means it is gone. */
  readonly listed: boolean;
  /** Used or revoked: the next request makes a new one. */
  readonly spent: boolean;
}

export const usePhoneLinkStore = create<{
  readonly link: PhoneLink | null;
  readonly creating: boolean;
  readonly failed: boolean;
}>(() => ({ link: null, creating: false, failed: false }));

export function updatePhoneLink(id: string, patch: { listed?: true; spent?: true }): void {
  usePhoneLinkStore.setState((state) =>
    state.link?.id === id ? { link: { ...state.link, ...patch } } : state,
  );
}

/** Makes a link unless the current one still works or one is already on its way. */
export async function ensurePhoneLink(input: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly scopes: ReadonlyArray<AuthGrantScope>;
  readonly earlierSessionIds: ReadonlySet<string>;
  /** Resolves to null when the server refused or could not be reached. */
  readonly create: (request: {
    readonly label: string;
    readonly scopes: ReadonlyArray<AuthGrantScope>;
  }) => Promise<AuthPairingCredentialResult | null>;
}): Promise<void> {
  const { link, creating } = usePhoneLinkStore.getState();
  if (creating) return;
  if (link?.environmentId === input.environmentId && !link.spent && link.expiresAtMs > Date.now()) {
    return;
  }
  usePhoneLinkStore.setState({ link: null, creating: true, failed: false });
  const result = await input.create({ label: input.label, scopes: input.scopes });
  usePhoneLinkStore.setState({
    creating: false,
    failed: result === null,
    link: result && {
      environmentId: input.environmentId,
      id: result.id,
      credential: result.credential,
      label: input.label,
      expiresAtMs: DateTime.toEpochMillis(result.expiresAt),
      earlierSessionIds: input.earlierSessionIds,
      listed: false,
      spent: false,
    },
  });
}

export function resetPhoneLink(): void {
  usePhoneLinkStore.setState({ link: null, creating: false, failed: false });
}
