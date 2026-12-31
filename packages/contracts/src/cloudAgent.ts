import * as Schema from "effect/Schema";

import { NonNegativeInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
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
  /** Other instances on the same sign-in, whose agents are these too. */
  sharedWith: Schema.optionalKey(Schema.Array(ProviderInstanceId)),
  displayName: Schema.String,
  /**
   * `notAllowed`: the user has not let Concordia use this account's sign-in. `unreadable`: the list
   * could not be read, which is not the same as an empty one.
   */
  state: Schema.Literals(["read", "notAllowed", "unreadable"]),
  agents: Schema.Array(CloudAgent),
  /** Set on an unreadable account: the chats that waited for its agents when it was last read. */
  unreadChats: Schema.optionalKey(Schema.Array(ThreadId)),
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
  /** How many pictures its tools gave it, such as pages it took a picture of. They are read apart. */
  pictureCount: Schema.optionalKey(NonNegativeInt),
});
export type CloudAgentConversation = typeof CloudAgentConversation.Type;

export const CloudAgentPicture = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  /** Only formats that cannot hold a script. */
  mediaType: Schema.Literals(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  base64: Schema.String,
});
export type CloudAgentPicture = typeof CloudAgentPicture.Type;

export const CloudAgentPictures = Schema.Struct({
  /** The newest ones, newest first. */
  pictures: Schema.Array(CloudAgentPicture),
  /** Older or very large pictures were left out. */
  truncated: Schema.Boolean,
});
export type CloudAgentPictures = typeof CloudAgentPictures.Type;

export const CloudAgentSendInput = Schema.Struct({
  ...CloudAgentTarget.fields,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
});
export type CloudAgentSendInput = typeof CloudAgentSendInput.Type;

export const CloudAgentStartInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  /** A checkout of the repository. The agent gets its branch from GitHub, not its files. */
  cwd: TrimmedNonEmptyString,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
  /** Absent leaves the choice to the provider. It reaches a command line, so the shape is closed. */
  model: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,127}$/)),
  ),
});
export type CloudAgentStartInput = typeof CloudAgentStartInput.Type;

export const CloudAgentStarted = Schema.Struct({
  agentId: CloudAgentId,
  /** The provider's words when it started from another place than the checkout's branch. */
  notice: Schema.optionalKey(Schema.String),
});
export type CloudAgentStarted = typeof CloudAgentStarted.Type;

export const CloudAgentBringInput = Schema.Struct({
  ...CloudAgentTarget.fields,
  /** The project here that has the agent's repository. */
  projectId: ProjectId,
});
export type CloudAgentBringInput = typeof CloudAgentBringInput.Type;

export const CloudAgentBrought = Schema.Struct({
  /** The chat that has a copy of the conversation, in a worktree on the agent's branch. */
  threadId: ThreadId,
  /** The provider's words when the branch may lack the agent's newest work. */
  notice: Schema.optionalKey(Schema.String),
});
export type CloudAgentBrought = typeof CloudAgentBrought.Type;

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
  notStarted: "The cloud agent did not start.",
  needsAnswer:
    "Claude Code has a question first, such as whether you trust this folder. Run claude in a terminal in this folder with this account, answer it, and send again.",
  startUnconfirmed:
    "Could not confirm that the cloud agent started. Look at your cloud agents before you send it again.",
  noBranch: "Its branch is not on GitHub yet. Ask the agent to push its work, then try again.",
  branchInUse:
    "Its branch is already checked out on this computer, such as by a chat that you brought here before.",
  notBrought: "Something went wrong on the way. The cloud agent itself is as it was. Try again.",
  textTooLong: "This message is too long to start a cloud agent with.",
} as const;

export class CloudAgentError extends Schema.TaggedError<CloudAgentError>()("CloudAgentError", {
  reason: Schema.Literals(
    Object.keys(CLOUD_AGENT_FAILURES) as Array<keyof typeof CLOUD_AGENT_FAILURES>,
  ),
  /** Why it did not work, in the provider's own words. Show it as plain text. */
  detail: Schema.optionalKey(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return CLOUD_AGENT_FAILURES[this.reason];
  }
}
