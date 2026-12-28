import { msg } from "gt-i18n";

export const OPTIONAL_NAVIGATION_ENTRIES = [
  "pullRequests",
  "issues",
  "cloudAgents",
  "usage",
  "computer",
] as const;

export const NAVIGATION_ENTRY_LABELS = {
  pullRequests: msg("Pull requests"),
  issues: msg({ context: "sidebar link to the list of issues" })`Issues`,
  cloudAgents: msg("Cloud agents"),
  usage: msg("Usage"),
  computer: msg("Processor and memory"),
};
