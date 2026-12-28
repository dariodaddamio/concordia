import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/** The provider's own id for the agent. It reaches a command line, so the shape is closed. */
const CloudAgentId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_-]{5,127}$/));

/**
 * `starting` is listed but not running yet. `needsInput` and `failed` are how its last turn ended; both wait for the user. `unknown` is a
 * state word this version does not know, which must not read as finished.
 */
export const CloudAgentStatus = Schema.Literals([
  "starting",
  "working",
  "needsInput",
  "failed",
  "idle",
  "unknown",
]);
export type CloudAgentStatus = typeof CloudAgentStatus.Type;

export const CloudAgent = Schema.Struct({
  id: CloudAgentId,
  /** Text from the service, which the agent can write. Show it as plain text. */
  title: Schema.String,
  status: CloudAgentStatus,
  /**
   * How the last turn of an `idle` agent ended. `waiting`: it goes on by itself, such as when its
   * tests end. `done`: it said so. Absent: not known, so it must not read as finished.
   */
  turnEnd: Schema.optionalKey(Schema.Literals(["waiting", "done"])),
  /** The service's words on how the last turn ended, such as a reached limit. */
  statusDetail: Schema.optionalKey(Schema.String),
  /** `owner/name`, the repository it works in first. */
  repository: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  lastActiveAt: Schema.String,
  archived: Schema.Boolean,
  url: Schema.String,
  /** The provider's id of the schedule or single start that created it. */
  scheduleId: Schema.optionalKey(Schema.String),
  /** The chat here whose agent, or a helper of it, started this one. */
  startedBy: Schema.optionalKey(Schema.Struct({ threadId: ThreadId, title: Schema.String })),
  /** The start of the newest message it wrote. Only where asked for; a full list has it only while it works. */
  latestMessage: Schema.optionalKey(Schema.Struct({ text: Schema.String, at: Schema.String })),
});
export type CloudAgent = typeof CloudAgent.Type;

export const CloudAgentAccount = Schema.Struct({
  instanceId: ProviderInstanceId,
  displayName: Schema.String,
  /**
   * `notAllowed`: the user has not let Concordia use this account's sign-in. `unreadable`: the list
   * could not be read, which is not the same as an empty one.
   */
  state: Schema.Literals(["read", "notAllowed", "unreadable"]),
  agents: Schema.Array(CloudAgent),
  /** The account has more agents than were read. */
  truncated: Schema.Boolean,
});
export type CloudAgentAccount = typeof CloudAgentAccount.Type;

export const CloudAgentListInput = Schema.Struct({
  /** The archived agents instead of the others. */
  archived: Schema.optionalKey(Schema.Boolean),
  /** Reads what the working agents wrote last too, which takes longer. */
  latestMessages: Schema.optionalKey(Schema.Boolean),
  /**
   * Only the agents that this chat started on these accounts, with what each wrote last, also the
   * finished ones. An older server ignores it and answers the plain list.
   */
  startedBy: Schema.optionalKey(
    Schema.Struct({ threadId: ThreadId, instanceIds: Schema.Array(ProviderInstanceId) }),
  ),
});
export type CloudAgentListInput = typeof CloudAgentListInput.Type;

export const CloudAgentList = Schema.Struct({
  accounts: Schema.Array(CloudAgentAccount),
});
export type CloudAgentList = typeof CloudAgentList.Type;

export const CloudAgentTarget = Schema.Struct({
  instanceId: ProviderInstanceId,
  agentId: CloudAgentId,
});
export type CloudAgentTarget = typeof CloudAgentTarget.Type;

export const CloudAgentMessage = Schema.Struct({
  id: Schema.String,
  author: Schema.Literals(["user", "agent"]),
  text: Schema.String,
  at: Schema.String,
});
export type CloudAgentMessage = typeof CloudAgentMessage.Type;

export const CloudAgentConversation = Schema.Struct({
  /** What it was asked to do: the first message. */
  task: Schema.NullOr(CloudAgentMessage),
  /** The newest messages after the task, oldest first. */
  messages: Schema.Array(CloudAgentMessage),
  /** Messages between the task and the first of `messages` were left out. */
  truncated: Schema.Boolean,
  /** Pull requests in its own repositories that it named. */
  pullRequestUrls: Schema.Array(Schema.String),
});
export type CloudAgentConversation = typeof CloudAgentConversation.Type;

export const CloudAgentSendInput = Schema.Struct({
  ...CloudAgentTarget.fields,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
});
export type CloudAgentSendInput = typeof CloudAgentSendInput.Type;

export const CloudAgentArchiveInput = Schema.Struct({
  ...CloudAgentTarget.fields,
  archived: Schema.Boolean,
});
export type CloudAgentArchiveInput = typeof CloudAgentArchiveInput.Type;

const CLOUD_AGENT_FAILURES = {
  unavailable: "This account cannot use cloud agents here.",
  notAllowed: "Allow usage access for this account in Settings to see its cloud agents.",
  unreadable: "The cloud agent could not be read. Try again.",
  notSent: "The message was not sent. An archived cloud agent takes no messages.",
  unconfirmed:
    "Could not confirm that the message arrived. Check the cloud agent before you send it again.",
  notChanged: "The cloud agent could not be changed. Try again.",
} as const;

export class CloudAgentError extends Schema.TaggedError<CloudAgentError>()("CloudAgentError", {
  reason: Schema.Literals(
    Object.keys(CLOUD_AGENT_FAILURES) as Array<keyof typeof CLOUD_AGENT_FAILURES>,
  ),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return CLOUD_AGENT_FAILURES[this.reason];
  }
}
