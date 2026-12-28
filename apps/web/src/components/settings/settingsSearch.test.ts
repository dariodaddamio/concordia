import { describe, expect, it } from "vite-plus/test";
import { mSource, type Msg } from "gt-react";

import {
  filterAvailableSettingsSearchItems,
  getSettingsSearchTargetScope,
  isSettingsSearchScopeAvailable,
  searchSettings,
  movedSettingsPlace,
  SETTINGS_ADVANCED_PAGES,
  SETTINGS_DETAIL_PAGE_PARENTS,
  SETTINGS_FOLDS,
  SETTINGS_PAGES,
  SETTINGS_SECTION_LABELS,
  settingsFoldTargetIds,
  type SettingsSearchItem,
} from "./settingsSearch";

const ITEMS: ReadonlyArray<SettingsSearchItem> = [
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/general",
    searchTerms: ["long lines in code previews"],
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/computers",
    searchTerms: ["remote pairing backend"],
  },
  {
    id: "providers",
    title: "Providers",
    to: "/settings/accounts",
    searchTerms: ["claude codex agents"],
  },
  {
    id: "provider-updates",
    title: "Update checks",
    to: "/settings/general",
  },
  {
    id: "automatic-updates",
    title: "Automatic updates",
    to: "/settings/general",
  },
];

const settingsWithEverythingAvailable = () =>
  filterAvailableSettingsSearchItems({
    hasEnvironment: true,
    hasProviderSettingsEnvironment: true,
    canManageLocalBackend: true,
    isWslSettingsRowVisible: true,
    hasThreadAutoSettlement: true,
    hasPrimaryEnvironment: true,
    hasPeerLinkHost: true,
    hasFastWorktreeCheckoutEnvironment: true,
    hasTextGeneratorsEnvironment: true,
    hasSecretProvidersEnvironment: true,
    hasMcpGatewayEnvironment: true,
  });

describe("searchSettings", () => {
  it("matches titles, sections, and remembered setting details", () => {
    expect(searchSettings("word", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    expect(searchSettings("network", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("computers", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("claude", ITEMS).map((item) => item.id)).toEqual(["providers"]);
    expect(searchSettings("long lines", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    const spanish = (message: string | Msg) =>
      message === "Word wrap" ? "Ajuste de línea" : mSource(message);
    expect(searchSettings("ajuste", ITEMS, spanish).map((item) => item.id)).toEqual(["word-wrap"]);
    const folded: ReadonlyArray<SettingsSearchItem> = [
      { id: "commit-style", title: "Commit style", to: "/settings/code", fold: "commit-writing" },
    ];
    const swedish = (message: string | Msg) =>
      message === SETTINGS_SECTION_LABELS["/settings/code"]
        ? "Projekt och kod"
        : message === SETTINGS_FOLDS["commit-writing"].title
          ? "Hur commits skrivs"
          : mSource(message);
    for (const query of ["Projekt och kod", "Hur commits skrivs", "pull request writing"]) {
      expect(
        searchSettings(query, folded, swedish).map((item) => item.id),
        query,
      ).toEqual(["commit-style"]);
    }
    for (const query of ["fallback", "fallback agent", "fallback model"]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "fallback-model",
        to: "/settings/chats",
        scope: "environment-defaults",
      });
    }
  });

  it("finds MCP servers only when an environment has some or the gateway on", () => {
    for (const enabled of [false, true]) {
      const ids = searchSettings(
        "mcp",
        filterAvailableSettingsSearchItems({
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasMcpGatewayEnvironment: enabled,
        }),
      ).map((item) => item.id);
      expect(ids.includes("mcp-servers")).toBe(enabled);
    }
  });

  it("gives every setting a place on a page the sidebar leads to", () => {
    const sources = Object.values(
      import.meta.glob<string>(["./*.tsx", "../onboarding/*.tsx", "!./*.test.tsx"], {
        query: "?raw",
        import: "default",
        eager: true,
      }),
    ).join("\n");
    // How rows and sections name their anchor: `setting("id")`, `id="id"`, `sectionId="id"` or `fold="id"`.
    const anchors = new Set(
      [...sources.matchAll(/(?:etting\(|\b(?:id|sectionId|fold)=(?:\{setting\()?)"([^"]+)"/g)].map(
        ([, id]) => id!,
      ),
    );
    const sidebar = new Set<string>([...SETTINGS_PAGES, ...SETTINGS_ADVANCED_PAGES]);
    const isReachable = (path: string): boolean =>
      sidebar.has(path) ||
      (path in SETTINGS_DETAIL_PAGE_PARENTS && isReachable(SETTINGS_DETAIL_PAGE_PARENTS[path]!));
    const everything = settingsWithEverythingAvailable();
    expect(everything.length).toBeGreaterThan(180);
    const lost = everything.filter((item) => {
      const anchor = item.targetId ?? item.id;
      return (
        !isReachable(item.to) ||
        (item.fold !== undefined &&
          (SETTINGS_FOLDS[item.fold].to !== item.to ||
            !anchors.has(item.fold) ||
            !settingsFoldTargetIds(item.fold).includes(anchor))) ||
        // The keybinding and host rows build theirs from the command and the host.
        !(
          anchors.has(anchor) ||
          item.keybindingCommand ||
          anchor.startsWith("source-control-host-")
        )
      );
    });
    expect(lost.map((item) => item.id)).toEqual([]);
  });

  it("leads old addresses and links to where each setting is now", () => {
    expect(movedSettingsPlace("/settings/threads", "")).toEqual({
      to: "/settings/chats",
      hash: "",
    });
    expect(movedSettingsPlace("/settings/worktrees", "")).toEqual({
      to: "/settings/code",
      hash: "worktrees",
    });
    expect(movedSettingsPlace("/settings/general", "chat-shortcut-numbers")).toEqual({
      to: "/settings/look",
      hash: "chat-shortcut-numbers",
    });
    expect(movedSettingsPlace("/settings/general", "sidebar")).toEqual({
      to: "/settings/look",
      hash: "sidebar",
    });
    expect(movedSettingsPlace("/settings/labs", "mcp-gateway-beta")?.to).toBe("/settings/accounts");
    expect(movedSettingsPlace("/settings/chats", "auto-settle-merged-threads")).toBeNull();
    for (const item of settingsWithEverythingAvailable()) {
      expect(movedSettingsPlace(item.to, item.targetId ?? item.id), item.id).toBeNull();
    }
  });

  it("finds settings by the section heading they sit under", () => {
    const ids = (query: string) => searchSettings(query).map((item) => item.id);
    expect(ids("creation")).toEqual(
      expect.arrayContaining([
        "storage-worktrees-location",
        "worktree-submodules",
        "start-from-origin",
      ]),
    );
    expect(ids("confirmations")).toEqual(
      expect.arrayContaining(["unpin-confirmation", "terminal-close-confirmation"]),
    );
  });

  it("matches query words across fields and ranks the strongest result first", () => {
    expect(searchSettings("pairing remote", ITEMS).map((item) => item.id)).toEqual([
      "network-access",
    ]);
    expect(
      searchSettings("remote pairing")
        .slice(0, 2)
        .map((item) => item.id),
    ).toEqual(["network-access", "connections-environment"]);
  });

  it("hides settings whose controls are unavailable", () => {
    const available = filterAvailableSettingsSearchItems({
      hasEnvironment: false,
      hasProviderSettingsEnvironment: false,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    });

    const gatedIds = new Set<string>([
      "follow-change-request-templates",
      "git-fetch-interval",
      "network-access",
      "provider-health-check-interval",
      "source-control-writer-model",
      "review-guide-model",
      "review-guide-instructions",
      "source-control-writing-style",
      "tailscale-https",
      "wsl-backend",
      "auto-settle-inactive-threads",
      "auto-settle-merged-threads",
      "days-before-auto-settle",
      "linked-environments",
      "agent-feedback",
    ]);
    expect(available.map((item) => item.id).filter((id) => gatedIds.has(id))).toEqual([]);
  });

  it("finds keybinding commands by label, command id, and default key", () => {
    expect(searchSettings("toggle sidebar")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("sidebar.toggle")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("mod+b")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("copy link")[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("opens Labs search results under All environments", () => {
    const labsItems = settingsWithEverythingAvailable().filter(
      (item) => item.to === "/settings/labs",
    );

    const blockedInAllScope = labsItems
      .filter(
        (item) =>
          !isSettingsSearchScopeAvailable(getSettingsSearchTargetScope(item.id)!.scope, "all"),
      )
      .map((item) => item.id);

    expect(blockedInAllScope).toEqual(["worktree-fast-checkout"]);
  });

  it("opens commit and pull request writing targets from project and checkout scopes", () => {
    for (const id of ["source-control-writing-style", "follow-change-request-templates"]) {
      const scope = getSettingsSearchTargetScope(id)!.scope;
      expect(isSettingsSearchScopeAvailable(scope, "project")).toBe(true);
      expect(isSettingsSearchScopeAvailable(scope, "checkout")).toBe(true);
    }
  });
});
