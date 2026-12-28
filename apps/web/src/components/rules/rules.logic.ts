import type {
  ProviderHook,
  ProviderInstanceId,
  ProviderRulesReport,
  ProviderRulesState,
} from "@concordia/contracts";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

/** States in which an account has the rules' hooks and at least one of them may not run. */
export const isNotEnforced = (state: ProviderRulesState | null | undefined) =>
  state !== null && state !== undefined && state !== "on" && state !== "none";

/** States a person can settle by looking at the hooks and trusting them. */
export const awaitsTrust = (state: ProviderRulesState | null | undefined) =>
  state === "untrusted" || state === "changed";

export function rulesStateLabel(state: ProviderRulesState, resolve: MessageResolver): string {
  switch (state) {
    case "on":
      return resolve(msg("Rules on"));
    case "untrusted":
      return resolve(msg("Rules not trusted yet"));
    case "changed":
      return resolve(msg("Rules changed, review again"));
    case "off":
      return resolve(msg("Rules installed, but not running"));
    case "partial":
      return resolve(msg("Some rules are not running"));
    case "incomplete":
      return resolve(msg("Some rules are missing"));
    case "none":
      return resolve(msg("No rules"));
    case "unknown":
      return resolve(msg("Rules could not be checked"));
  }
}

/** When a hook runs, in plain words. Codex and Claude spell the same moments differently. */
export function hookMoment(event: string, resolve: MessageResolver): string {
  switch (event.toLowerCase().replaceAll(/[^a-z]/g, "")) {
    case "sessionstart":
      return resolve(msg("When a chat starts or continues"));
    case "sessionend":
      return resolve(msg("When a chat's agent shuts down"));
    case "userpromptsubmit":
      return resolve(msg("When you send a message"));
    case "pretooluse":
      return resolve(msg("Before the agent uses a tool"));
    case "permissionrequest":
      return resolve(msg("When the agent asks for permission"));
    case "posttooluse":
      return resolve(msg("After the agent used a tool"));
    case "posttoolusefailure":
      return resolve(msg("After a tool failed"));
    case "subagentstart":
      return resolve(msg("When a subagent starts"));
    case "subagentstop":
      return resolve(msg("When a subagent finishes"));
    case "precompact":
      return resolve(msg("Before the chat is compacted"));
    case "postcompact":
      return resolve(msg("After the chat was compacted"));
    case "notification":
      return resolve(msg("When the agent sends a notification"));
    case "stop":
      return resolve(msg("When the agent finishes its answer"));
    default:
      return resolve(msg`On the event ${{ event }}`);
  }
}

/**
 * A command in which every character that can be invisible or pass for another is written out, so
 * two different commands never look the same. Only printable ASCII is certain to be neither: a list
 * of the rest would miss letters of other scripts, and whatever the next Unicode adds. Also written
 * out: spaces that a line break or another space hides, and a backslash that imitates this notation.
 */
export const readableCommand = (command: string) =>
  command.replaceAll(/[^ -~]| (?=[ \n]|$)|\\(?=u\{)/gu, (character) => {
    const written = `\\u{${character.codePointAt(0)!.toString(16).padStart(4, "0")}}`;
    return character === "\n" ? `${written}\n` : written;
  });

export const needsTrust = (hook: ProviderHook) => hook.trust === "new" || hook.trust === "changed";

export const rulesOf = (report: ProviderRulesReport) =>
  report.hooks.filter((hook) => hook.owner === "rules");

export const canReview = (report: ProviderRulesReport) =>
  report.asksForTrust && report.program.installed && rulesOf(report).some(needsTrust);

/**
 * Two accounts with the same key have the same hooks, apart from the folder. The provider's hash is
 * part of it, so a difference that nothing here shows still gets a screen of its own.
 */
const reviewKey = (report: ProviderRulesReport) =>
  JSON.stringify(rulesOf(report).map(({ id: _id, file: _file, ...definition }) => definition));

/** The accounts to review next, together when their hooks are the same. Empty when none is left. */
export function nextReview(
  reports: ReadonlyArray<ProviderRulesReport>,
  skipped: ReadonlySet<ProviderInstanceId>,
): ReadonlyArray<ProviderRulesReport> {
  const open = reports.filter((report) => canReview(report) && !skipped.has(report.instanceId));
  const [first] = open;
  if (first === undefined) return [];
  const key = reviewKey(first);
  return open.filter((report) => reviewKey(report) === key);
}
