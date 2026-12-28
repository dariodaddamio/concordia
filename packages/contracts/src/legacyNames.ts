/**
 * Names Concordia wrote while it still carried T3 Code's. Saved chats, settings, schedules, project
 * files and linked machines on an older version keep using them, so they are read here and never
 * written or listed again. What a browser stores is moved to today's keys by the first script in
 * `apps/web/index.html`, before anything reads it.
 */

/** Tools that lost only their `t3_` prefix. `t3_code_import` keeps it: it is about T3 Code. */
const UNPREFIXED_TOOLS = [
  "attachment_discard",
  "attachment_prepare_upload",
  "background_wait",
  "environment_link",
  "environment_links",
  "environment_preferences_update",
  "environment_read",
  "environment_unlink",
  "mcp_server_update",
  "mcp_servers_read",
  "pending_request",
  "pending_request_list",
  "pending_request_read",
  "pending_request_respond",
  "preview_close",
  "preview_list",
  "project_clone",
  "project_create",
  "project_delete",
  "project_list",
  "project_read",
  "project_update",
  "queue_cancel",
  "queue_edit",
  "queue_list",
  "queue_promote_to_steer",
  "queue_read",
  "queue_reorder",
  "submit_output",
  "theme_read",
  "theme_set",
  "thread_configuration",
  "thread_configure",
  "thread_force_stop",
  "thread_fork",
  "thread_group",
  "thread_handoff",
  "thread_import",
  "thread_interrupt",
  "thread_launch",
  "thread_list",
  "thread_merge_back",
  "thread_organize",
  "thread_read",
  "thread_search",
  "thread_send",
  "thread_send_attachments",
  "thread_start",
  "thread_transfer",
  "thread_transfers",
  "thread_update",
  "thread_wait",
  "usage_limits_read",
  "widget_delete",
  "widget_list",
  "widget_set",
  "workflow_stop",
  "worktree_handoff",
  "worktree_list",
  "worktree_status",
] as const;

export const LEGACY_TOOL_BY_NAME: ReadonlyMap<string, string> = new Map([
  ...UNPREFIXED_TOOLS.map((name) => [name, `t3_${name}`] as const),
  ["app_feedback", "t3_feedback"],
  ["message_queue", "t3_queue"],
  ["workflow_run", "t3_workflow"],
]);
const TOOL_BY_LEGACY_NAME: ReadonlyMap<string, string> = new Map(
  Array.from(LEGACY_TOOL_BY_NAME, ([name, legacy]) => [legacy, name]),
);

/** The tool's name today, for a call or a saved chat that uses its old one. */
export const currentToolName = (name: string): string => TOOL_BY_LEGACY_NAME.get(name) ?? name;

const LEGACY_MCP_RULE = /^mcp__t3-code(?:__(?<tool>[^(]+)(?<rest>\(.*)?)?$/s;

/**
 * What a permission rule in an agent's own settings means today, when it names a tool by the
 * `mcp__t3-code__` name. A pattern over the old `t3_` prefix becomes one rule for each tool that
 * had it. Any other rule means nothing here and gives none.
 */
export function currentMcpToolRules(rule: string): ReadonlyArray<string> {
  const match = LEGACY_MCP_RULE.exec(rule.trim());
  if (match === null) return [];
  const { tool, rest = "" } = match.groups ?? {};
  if (tool === undefined) return ["mcp__concordia"];
  if (!tool.startsWith("t3_") || !tool.includes("*")) {
    return [`mcp__concordia__${currentToolName(tool)}${rest}`];
  }
  const pattern = new RegExp(
    `^${tool
      .split("*")
      .map((part) => part.replace(/[^\w]/g, "\\$&"))
      .join(".*")}$`,
  );
  return Array.from(LEGACY_TOOL_BY_NAME)
    .filter(([, legacy]) => pattern.test(legacy))
    .map(([name]) => `mcp__concordia__${name}${rest}`);
}

/** Text from an older version that tells an agent which tools to call, with today's names. */
export const withCurrentToolNames = (text: string): string =>
  text.replace(/\bt3_[a-z_]+/g, currentToolName);

/** What an older version calls this tool. */
export const legacyToolName = (name: string): string => LEGACY_TOOL_BY_NAME.get(name) ?? name;

const LEGACY_THEME_ID_BY_ID: Readonly<Record<string, string>> = {
  "concordia-orchid": "t3-chat",
  "concordia-stock": "t3-code",
};

/** A built-in theme's id today, for a saved choice or a command that uses its old one. */
export const currentThemeId = (id: string): string =>
  Object.entries(LEGACY_THEME_ID_BY_ID).find(([, legacy]) => legacy === id)?.[0] ?? id;

/** What an older version calls this theme. */
export const legacyThemeId = (id: string): string =>
  Object.hasOwn(LEGACY_THEME_ID_BY_ID, id) ? LEGACY_THEME_ID_BY_ID[id]! : id;

/** Matches a link scheme by either name, for the patterns that find links in text. */
export const linkSchemePattern = (kind: "citation" | "context" | "thread") =>
  `(?:concordia|t3)-${kind}`;

/** A link from an older message, with the scheme new ones get. */
export const currentLinkHref = (href: string): string =>
  href.replace(/^t3-(?=(?:citation|context|thread):)/, "concordia-");

/** Text or a value with text in it, for an older version that reads only the old links; the same
 * value when it has none. */
export function withLegacyLinks<T>(value: T): T {
  const legacy = (text: string) =>
    text.replace(/\bconcordia-(?=(?:citation|context|thread):\/\/)/g, "t3-");
  const visit = (part: unknown): unknown => {
    if (typeof part === "string") return legacy(part);
    if (Array.isArray(part)) {
      const items = part.map(visit);
      return items.some((item, index) => item !== part[index]) ? items : part;
    }
    if (typeof part !== "object" || part === null) return part;
    // Class instances such as dates and files are not message text.
    const prototype = Object.getPrototypeOf(part);
    if (prototype !== Object.prototype && prototype !== null) return part;
    const entries = Object.entries(part).map(([key, entry]) => [key, entry, visit(entry)] as const);
    return entries.some(([, before, after]) => before !== after)
      ? Object.fromEntries(entries.map(([key, , after]) => [key, after]))
      : part;
  };
  return visit(value) as T;
}

/** The key an older version, or T3 Code in the same repository, keeps in Git's config for a branch.
 * Undefined for a key that is not Concordia's own. */
export const legacyGitConfigKey = (key: string): string | undefined =>
  /^branch\..*\.concordia-[a-z-]+$/s.test(key)
    ? key
        // Git reports the last part of a key in small letters.
        .replace(/concordia-tanstack-source-pull$/, "t3tanstacksourcepull")
        .replace(/concordia-(?=[a-z-]+$)/, "t3-")
    : undefined;

const LEGACY_FILE_BY_NAME = {
  ".concordia/vcs.json": ".t3code/vcs.json",
  ".concordia-complete": ".t3-complete",
  ".concordia-rule-copies.json": ".t3-rule-copies.json",
  "concordia-certificate-approvals.json": "t3code-certificate-approvals.json",
  "concordia-runtime-modes.json": "t3-runtime-modes.json",
  "concordia-submodules-pending": "t3-submodules-pending",
} as const;

/** What an older version calls this file. It is read while there is none by today's name. */
export const legacyFileName = (name: keyof typeof LEGACY_FILE_BY_NAME): string =>
  LEGACY_FILE_BY_NAME[name];

/** A linked computer's name as today's version writes it, for links made under the old one. */
export const currentLinkLabel = (label: string): string =>
  label.replace(/^T3 Code · /, "Concordia · ");

/** Whether an installed CLI package is Concordia's, whose package had T3 Code's name. */
export const isOwnCliPackage = (name: string): boolean => name === "concordia" || name === "t3";

/**
 * Variables for a command the user or an older version wrote, with each `CONCORDIA_` one also under
 * the `T3_` name it had.
 */
export const withLegacyVariables = (
  variables: Readonly<Record<string, string>>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(variables).flatMap(([name, value]) => [
      [name, value],
      [name.replace(/^CONCORDIA_/, "T3_"), value],
    ]),
  );
