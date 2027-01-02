import { useAtomValue } from "@effect/atom-react";
import { parseThreadKey, threadKey } from "@concordia/client-runtime/state/entities";
import type {
  OrchestrationV2AnswerState,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@concordia/contracts";
import { answerMessages, answerProgress } from "@concordia/shared/answerProgress";
import { Atom } from "effect/reactivity";

import { environmentThreadDetails } from "./threads";

type AnswerStates = Readonly<Record<string, OrchestrationV2AnswerState>>;

const NO_STATES: AnswerStates = {};
const NO_STATES_ATOM = Atom.make(NO_STATES);

/** Where each answer of an open chat stands, read from its message and turn. */
const answerStatesAtom = Atom.family((key: string) =>
  Atom.make((get): AnswerStates => {
    const projection = get(
      environmentThreadDetails.quietThreadAtom(parseThreadKey(key)),
    )?.projection;
    if (projection === undefined) return NO_STATES;
    const states: Record<string, OrchestrationV2AnswerState> = {};
    const unread = new Set(
      projection.turnItems.flatMap((item) =>
        item.type === "user_message" && item.status === "pending" ? [item.messageId] : [],
      ),
    );
    const messages = answerMessages(projection.messages);
    const pending = new Set(
      projection.runtimeRequests.flatMap((request) =>
        request.decisionDelivery?.channel === "pending" ? [request.id] : [],
      ),
    );
    for (const item of projection.turnItems) {
      if (item.type !== "user_input_request" || item.questionAnswer === undefined) continue;
      const { requestId } = item;
      const message = messages.get(requestId);
      // Without a message, the waiting tool call took the answer and its own turn went on.
      const progress =
        message === undefined
          ? answerProgress(pending.has(requestId) ? null : item.runId, projection.runs, false)
          : answerProgress(message.runId, projection.runs, unread.has(message.id));
      if (progress !== undefined) states[requestId] = progress.state;
    }
    return states;
  }).pipe(Atom.withLabel(`web-answer-states:${key}`)),
);

/** Null without an answer, and once the chat left a broken-off turn behind. */
export const useAnswerState = (
  threadRef: ScopedThreadRef | null,
  requestId: RuntimeRequestId,
): OrchestrationV2AnswerState | null =>
  useAtomValue(
    threadRef === null ? NO_STATES_ATOM : answerStatesAtom(threadKey(threadRef)),
    (states) => states[requestId] ?? null,
  );
