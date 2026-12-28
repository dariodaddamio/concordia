import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  startsWithCommand,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ServerSettingsService } from "../serverSettings.ts";

const MINUTE = 60_000;
/** A shorter pause says nothing about the person having been away. */
const QUIET_FROM = 10 * MINUTE;
const DELIVERY_FROM = MINUTE;

// Strict, so that it never takes a line a person typed.
const MESSAGE_TIME_LINE =
  /^\[Sent (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} [A-Za-z0-9_+/-]+(?:, [^\]\n]* after the last activity in this chat)?(?:, delivered [^\]\n]*)?\]\n\n/;

function localTime(at: DateTime.Utc, timeZone: string) {
  const parts = new Map(
    new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    })
      .formatToParts(DateTime.toEpochMillis(at))
      .map(({ type, value }) => [type, value]),
  );
  return {
    day: `${parts.get("weekday")}, ${parts.get("day")} ${parts.get("month")} ${parts.get("year")}`,
    clock: `${parts.get("hour")}:${parts.get("minute")}`,
  };
}

function duration(millis: number): string {
  const minutes = Math.floor(millis / MINUTE);
  const hours = Math.floor(minutes / 60);
  const parts =
    hours >= 24
      ? [`${Math.floor(hours / 24)} d`, hours % 24 && `${hours % 24} h`]
      : [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`];
  return parts.filter(Boolean).join(" ");
}

/** An unknown name comes from a client whose time zone data is newer than this server's. */
function knownTimeZone(timeZone: string | undefined): string {
  if (timeZone !== undefined) {
    try {
      return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
    } catch {}
  }
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * When the turn before the message ended, or null while a turn was running and in a chat without
 * one. `runs` may hold the message's own run: it started with the message, or it was steered by it.
 */
function quietSince(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "startedAt" | "completedAt">>,
  sentAt: DateTime.Utc,
): DateTime.Utc | null {
  let last: DateTime.Utc | null = null;
  for (const { startedAt, completedAt } of runs) {
    if (startedAt === null || DateTime.isGreaterThanOrEqualTo(startedAt, sentAt)) continue;
    if (completedAt === null || DateTime.isGreaterThan(completedAt, sentAt)) return null;
    if (last === null || DateTime.isGreaterThan(completedAt, last)) last = completedAt;
  }
  return last;
}

/**
 * The line in front of `text` that tells a model when the message was sent. Everything in it is
 * read from saved data, never from the clock, so a retry sends the same line. A text that a
 * provider parses from its start stays as it is.
 */
export function withMessageTime(
  message: Pick<
    OrchestrationV2ConversationMessage,
    "createdAt" | "sentAt" | "timeZone" | "workflowScript"
  >,
  times: {
    readonly deliveredAt: DateTime.Utc;
    readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "startedAt" | "completedAt">>;
  },
  text: string,
): string {
  if (
    // The turn start replaces an empty text with a request of its own.
    text === "" ||
    message.workflowScript === true ||
    startsWithCommand(text) ||
    /^\s*Ultrathink:/i.test(text)
  ) {
    return text;
  }
  const sentAt =
    message.sentAt === undefined ? message.createdAt : DateTime.makeUnsafe(message.sentAt);
  const timeZone = knownTimeZone(message.timeZone);
  const sent = localTime(sentAt, timeZone);
  const parts = [`Sent ${sent.day}, ${sent.clock} ${timeZone}`];
  const since = quietSince(times.runs, sentAt);
  const quiet = since === null ? 0 : DateTime.toEpochMillis(sentAt) - DateTime.toEpochMillis(since);
  if (quiet >= QUIET_FROM) parts.push(`${duration(quiet)} after the last activity in this chat`);
  const waited = DateTime.toEpochMillis(times.deliveredAt) - DateTime.toEpochMillis(sentAt);
  if (waited > DELIVERY_FROM) {
    const delivered = localTime(times.deliveredAt, timeZone);
    parts.push(
      `delivered ${delivered.day === sent.day ? "" : `${delivered.day}, `}${delivered.clock}`,
    );
  }
  return `[${parts.join(", ")}]\n\n${text}`;
}

export const tellsAgentsTime = (settings: ServerSettingsService["Service"]) =>
  settings.getSettings.pipe(
    Effect.map(({ tellAgentsTime }) => tellAgentsTime),
    Effect.orElseSucceed(() => false),
  );

type SendingFields = Pick<OrchestrationV2ConversationMessage, "timeZone" | "sentAt">;

export const sendingFields = ({ timeZone, sentAt }: SendingFields): SendingFields => ({
  ...(timeZone === undefined ? {} : { timeZone }),
  ...(sentAt === undefined ? {} : { sentAt }),
});

/** For a stored message that is dispatched again, which gives it a new `createdAt`. */
export const resendingFields = (
  message: SendingFields & Pick<OrchestrationV2ConversationMessage, "createdAt">,
): SendingFields =>
  sendingFields({ ...message, sentAt: message.sentAt ?? DateTime.formatIso(message.createdAt) });

/** A provider's own transcript holds the line as part of the prompt. */
export const withoutMessageTime = (text: string) => text.replace(MESSAGE_TIME_LINE, "");
