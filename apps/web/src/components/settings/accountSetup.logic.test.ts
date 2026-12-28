import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderAuthState,
  type ServerProvider,
} from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  accountNameFromEmail,
  accountSetupView,
  findSameAccount,
  ownsAccountFolder,
} from "./accountSetup.logic";

const claude = ProviderDriverKind.make("claudeAgent");
const provider = (id: string, auth: ServerProvider["auth"], installed = true): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: claude,
  enabled: true,
  installed,
  version: null,
  status: "ready",
  auth,
  checkedAt: "2026-12-22T12:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
});
const signedIn = (id: string, email?: string, workspaceId?: string) =>
  provider(id, {
    status: "authenticated",
    ...(email ? { email } : {}),
    ...(workspaceId ? { workspaceId } : {}),
  });

describe("account names", () => {
  it("never carries the whole email and stays unique", () => {
    expect(accountNameFromEmail("sam.work@example.org", [])).toBe("sa••@ex••.org");
    expect(accountNameFromEmail("me@x.io", [])).toBe("m••@••.io");
    expect(accountNameFromEmail("sam.work@example.org", ["sa••@ex••.org"])).toBe("sa••@ex••.org 2");
  });
});

describe("findSameAccount", () => {
  it("matches email and workspace, and says when a workspace is unknown", () => {
    const added = signedIn("new", "A@example.com", "w1");
    const same = signedIn("claudeAgent", "a@example.com", "w1");
    const unknown = signedIn("unknown", "a@example.com");
    const otherWorkspace = signedIn("other", "a@example.com", "w2");
    expect(findSameAccount(added, [added, otherWorkspace])).toBeNull();
    expect(findSameAccount(added, [added, unknown, same])).toEqual({
      provider: same,
      sameWorkspace: true,
    });
    expect(findSameAccount(added, [added, unknown])?.sameWorkspace).toBe(false);
    expect(findSameAccount(signedIn("new"), [same])).toBeNull();
  });
});

describe("ownsAccountFolder", () => {
  it("needs both the saved state and a folder Concordia made", () => {
    const config = { homePath: "C:\\Users\\a\\homes\\claude-0123456789ab" };
    expect(ownsAccountFolder({ driver: claude, accountSetup: "done", config })).toBe(true);
    // Typed by hand, or moved to a folder of the owner's choice.
    expect(ownsAccountFolder({ driver: claude, config })).toBe(false);
    const moved = { homePath: "~/.claude_personal" };
    expect(ownsAccountFolder({ driver: claude, accountSetup: "done", config: moved })).toBe(false);
  });
});

describe("accountSetupView", () => {
  const auth = (phase: ProviderAuthState["phase"]): ProviderAuthState => ({
    instanceId: ProviderInstanceId.make("new"),
    phase,
    flowId: "mine",
    authorizationUrl: null,
    expiresAt: null,
    message: null,
  });
  const view = (input: Partial<Parameters<typeof accountSetupView>[0]>) =>
    accountSetupView({
      auth: auth("idle"),
      provider: provider("new", { status: "unauthenticated" }),
      pending: false,
      failed: false,
      duplicate: false,
      ...input,
    });

  it("asks about the account only once its email is known", () => {
    expect(view({ auth: auth("succeeded") })).toBe("verifying");
    expect(view({ auth: auth("succeeded"), provider: signedIn("new") })).toBe("name");
    const known = signedIn("new", "a@example.com");
    expect(view({ provider: known })).toBe("confirm");
    expect(view({ provider: known, duplicate: true })).toBe("duplicate");
    // A second try must not show the first account again.
    expect(view({ provider: known, auth: auth("starting") })).toBe("starting");
    expect(view({ provider: known, pending: true })).toBe("starting");
    // Nothing to confirm yet: which sign-in this is, or that it finished at all, is not known.
    expect(view({ provider: known, auth: null })).toBe("verifying");
    expect(view({ provider: known, auth: auth("cancelled") })).toBe("signedOut");
    expect(view({ provider: known, auth: auth("failed") })).toBe("failed");
  });

  it("says when another client runs the sign-in", () => {
    for (const phase of ["starting", "waiting", "verifying"] as const)
      expect(view({ auth: { ...auth(phase), flowId: null } })).toBe("elsewhere");
  });

  it("offers the installer before a retry when the CLI is missing", () => {
    const missing = {
      ...provider("new", { status: "unknown" }, false),
      status: "error" as const,
    };
    expect(view({ provider: missing, auth: auth("failed") })).toBe("cliMissing");
    expect(view({ auth: auth("failed") })).toBe("failed");
    expect(view({ auth: auth("cancelled") })).toBe("signedOut");
  });
});
