import { msg } from "gt-react";

type PopupCommandSurface =
  | { readonly kind: "usage" }
  | { readonly kind: "dialog" }
  | { readonly kind: "control"; readonly control: "model" | "composer.effort" | "composer.mode" }
  | {
      readonly kind: "settings";
      readonly to:
        | "/settings/start"
        | "/settings/keybindings"
        | "/settings/look"
        | "/settings/accounts"
        | "/settings/diagnostics";
      /** The part of the page to open. */
      readonly hash?: string;
    }
  | { readonly kind: "chatSearch" }
  | { readonly kind: "feedback" };

interface PopupCommandDefinition {
  readonly title: string;
  readonly description: string;
  readonly surface: PopupCommandSurface;
}

/** Bare slash commands that open a window here instead of posting. */
export const POPUP_COMMANDS = {
  model: {
    title: msg("Model"),
    description: msg("Switch response model for this chat"),
    surface: { kind: "control", control: "model" },
  },
  effort: {
    title: msg("Effort"),
    description: msg("Choose how much the model thinks"),
    surface: { kind: "control", control: "composer.effort" },
  },
  mode: {
    title: msg("Mode"),
    description: msg("Choose what the agent may do without asking"),
    surface: { kind: "control", control: "composer.mode" },
  },
  permissions: {
    title: msg("Permissions"),
    description: msg("Same as /mode"),
    surface: { kind: "control", control: "composer.mode" },
  },
  usage: {
    title: msg("Usage limits"),
    description: msg("Show how much of your plan is left"),
    surface: { kind: "usage" },
  },
  context: {
    title: msg("Context window"),
    description: msg("Show how full this chat's context is"),
    surface: { kind: "dialog" },
  },
  cost: {
    title: msg("Tokens and limits"),
    description: msg("Show the tokens and plan limits this chat uses"),
    surface: { kind: "dialog" },
  },
  status: {
    title: msg("Status"),
    description: msg("Show version, account, model and folder"),
    surface: { kind: "dialog" },
  },
  agents: {
    title: msg("Subagents"),
    description: msg("Show the subagents of this chat"),
    surface: { kind: "dialog" },
  },
  skills: {
    title: msg("Skills"),
    description: msg("List the skills this agent can use"),
    surface: { kind: "dialog" },
  },
  resume: {
    title: msg("Find a chat"),
    description: msg("Search your chats and open one"),
    surface: { kind: "chatSearch" },
  },
  config: {
    title: msg("Settings"),
    description: msg("Open settings"),
    surface: { kind: "settings", to: "/settings/start" },
  },
  keybindings: {
    title: msg("Keybindings"),
    description: msg("Open keyboard shortcuts"),
    surface: { kind: "settings", to: "/settings/keybindings" },
  },
  theme: {
    title: msg("Theme"),
    description: msg("Open colors and appearance"),
    surface: { kind: "settings", to: "/settings/look" },
  },
  mcp: {
    title: msg("MCP servers"),
    description: msg("Open tools and MCP servers"),
    surface: { kind: "settings", to: "/settings/accounts", hash: "account-tools" },
  },
  hooks: {
    title: msg("Hooks"),
    description: msg("Show where this agent keeps its hooks"),
    surface: { kind: "dialog" },
  },
  memory: {
    title: msg("Memory files"),
    description: msg("Show where this agent keeps its instructions"),
    surface: { kind: "dialog" },
  },
  doctor: {
    title: msg("Diagnostics"),
    description: msg("Open logs, processes and health checks"),
    surface: { kind: "settings", to: "/settings/diagnostics" },
  },
  update: {
    title: msg("Update"),
    description: msg("Show the version and check for an update"),
    surface: { kind: "dialog" },
  },
  feedback: {
    title: msg("Send feedback"),
    description: msg("Say what happened in Concordia, or what you would like"),
    surface: { kind: "feedback" },
  },
  help: {
    title: msg("Commands"),
    description: msg("List the commands that open a window"),
    surface: { kind: "dialog" },
  },
} as const satisfies Record<string, PopupCommandDefinition>;

export type PopupCommand = keyof typeof POPUP_COMMANDS;

/** The commands whose surface is a dialog of their own. */
export type DialogCommand = {
  [Command in PopupCommand]: (typeof POPUP_COMMANDS)[Command]["surface"]["kind"] extends "dialog"
    ? Command
    : never;
}[PopupCommand];

export const POPUP_COMMAND_NAMES = Object.keys(POPUP_COMMANDS) as ReadonlyArray<PopupCommand>;

export function isPopupCommand(name: string): name is PopupCommand {
  return Object.hasOwn(POPUP_COMMANDS, name);
}

const COMMAND_START = /^\s*(?:\/|$)/;
const BARE_COMMAND = /^\s*\/([a-z]+)\s*$/i;

/** Whether text can still turn into a bare command, which is also true before anything is typed. */
export const startsLikeCommand = (text: string) => COMMAND_START.test(text);

/** The command a whole message consists of. Text after it makes it a message for the agent. */
export function parsePopupCommand(text: string): PopupCommand | null {
  const name = BARE_COMMAND.exec(text)?.[1]?.toLowerCase();
  return name !== undefined && isPopupCommand(name) ? name : null;
}
