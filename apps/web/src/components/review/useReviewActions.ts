import {
  AuthOrchestrationOperateScope,
  type ModelSelection,
  type ReviewAnswers,
  type UserInputAttachments,
} from "@concordia/contracts";
import { thrownErrorMessage } from "@concordia/client-runtime/errors";
import { containsDecisionSecret } from "@concordia/client-runtime/secret-request";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import { questionAnswerModel } from "@concordia/client-runtime/state/thread-requests";
import { msg, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { requestConfirmDialog } from "../../confirmDialog";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import {
  clearQuestionAttachmentDraft,
  countQuestionAttachments,
  markAnswerSent,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { draftAnswer, type Review } from "./review.logic";
import {
  clearSentReviewDrafts,
  readReviewDraft,
  returnReviewDraftToComposer,
  reviewDraftKey,
} from "./reviewDrafts";
import { reviewPictureTarget } from "./useReviewPictureCounts";

/** Resolves with whether the reply was taken; a refusal is kept in `error` beside the drafts. */
export function useReviewActions(review: Review, savedModel: ModelSelection | undefined) {
  const m = useMessages();
  const { threadRef, requestId } = review;
  const { environmentId, threadId } = threadRef;
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const confirmKeys = async (texts: ReadonlyArray<string | undefined>) =>
    !texts.some((text) => text !== undefined && containsDecisionSecret(text)) ||
    (await requestConfirmDialog(m(msg("Send this possible key anyway?")), {
      confirmLabel: m(msg("Send anyway")),
    }));

  const collectPictures = async (questionIds: ReadonlyArray<string>) => {
    const entries: Array<readonly [string, UserInputAttachments[string]]> = [];
    for (const questionId of questionIds) {
      const target = reviewPictureTarget(review, questionId);
      const { counts } = useQuestionAttachmentPreparation.getState();
      if ((counts[target] ?? 0) > 0) return m(msg("Wait until the pictures are ready."));
      const images = useComposerDraftStore.getState().getComposerDraft(target)?.images ?? [];
      if (images.length === 0) continue;
      // A picture restored after a restart has its bytes but no upload yet.
      for (const image of images)
        startAttachmentUpload({ environmentId, image, draftTarget: target });
      await awaitAttachmentUploads(images.map(({ id }) => id));
      await refreshExpiredAttachmentUploads({ environmentId, images, draftTarget: target });
      const uploaded = getUploadedAttachments({ environmentId, images });
      if (!uploaded) {
        return m(msg("A picture did not upload. Remove it or try again."));
      }
      entries.push([questionId, uploaded as UserInputAttachments[string]]);
    }
    return Object.fromEntries(entries);
  };

  const run = async (work: () => Promise<string | true | null>): Promise<boolean> => {
    if (inFlight.current) return false;
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      setError(m(msg("This connection cannot change chats.")));
      return false;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const outcome = await work().catch(
      (cause: unknown) =>
        thrownErrorMessage(cause, m) ?? m(msg("The answers were not sent. Try again.")),
    );
    inFlight.current = false;
    setBusy(false);
    if (typeof outcome === "string") setError(outcome);
    return outcome === true;
  };

  const failureText = (result: Extract<AtomCommandResult<unknown, unknown>, { _tag: "Failure" }>) =>
    isAtomCommandInterrupted(result)
      ? null
      : (thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        m(msg("The answers were not sent. Try again.")));

  const send = (questionIds: ReadonlyArray<string>) =>
    run(async () => {
      const { pending } = review;
      if (pending === undefined) return m(msg("This review is closed."));
      const key = reviewDraftKey(threadRef, requestId);
      const drafts = readReviewDraft(key).items;
      const sent = Object.fromEntries(questionIds.map((id) => [id, drafts[id]]));
      const answers: ReviewAnswers = Object.fromEntries(
        questionIds.map((id) => [id, draftAnswer(drafts[id])]),
      );
      const texts = Object.values(answers).flatMap((answer) => [
        answer.comment,
        ...(answer.pins ?? []).map((pin) => pin.comment),
      ]);
      if (!(await confirmKeys(texts))) return null;
      const pictures = await collectPictures(questionIds);
      if (typeof pictures === "string") return pictures;
      const composer = useComposerDraftStore.getState().getComposerDraft(threadRef);
      const pick =
        composer?.modelSelectionExplicit && composer.activeProvider
          ? composer.modelSelectionByProvider[composer.activeProvider]
          : undefined;
      const unmarkAnswerSent = markAnswerSent(environmentId, threadId, requestId);
      const result = await respond({
        environmentId,
        input: {
          threadId,
          requestId,
          reviewAnswers: answers,
          ...questionAnswerModel(pending, savedModel, pick),
          ...(Object.keys(pictures).length > 0 ? { attachmentsByQuestionId: pictures } : {}),
        },
      });
      if (result._tag === "Failure") {
        unmarkAnswerSent();
        return failureText(result);
      }
      clearSentReviewDrafts(key, sent);
      for (const id of questionIds) clearQuestionAttachmentDraft(reviewPictureTarget(review, id));
      // The rest of the review can still be answered on another device.
      unmarkAnswerSent();
      return true;
    });

  const ask = (questionId: string, text: string) =>
    run(async () => {
      if (!(await confirmKeys([text]))) return null;
      const result = await respond({
        environmentId,
        input: { threadId, requestId, clarification: { questionId, text: text.trim() } },
      });
      return result._tag === "Failure" ? failureText(result) : true;
    });

  const close = () =>
    run(async () => {
      const unsent =
        Object.values(readReviewDraft(reviewDraftKey(threadRef, requestId)).items).some(
          (item) =>
            item.comment?.trim() ||
            item.question?.trim() ||
            item.pins?.some((pin) => pin.comment.trim()),
        ) ||
        countQuestionAttachments(
          review.questions.map((question) => reviewPictureTarget(review, question.id)),
        ) > 0;
      const confirmed = await requestConfirmDialog(
        unsent
          ? m(
              msg(
                "Close this review without sending the rest? What you typed moves to the message field. Pictures you added are removed.",
              ),
            )
          : m(msg("Close this review without sending the rest?")),
        { confirmLabel: m(msg("Close review")) },
      );
      if (!confirmed) return null;
      const result = await dismiss({ environmentId, input: { threadId, requestId } });
      if (result._tag === "Failure") return failureText(result);
      returnReviewDraftToComposer(threadRef, requestId);
      return true;
    });

  return { send, ask, close, busy, error, clearError: () => setError(null) };
}

export type ReviewActions = ReturnType<typeof useReviewActions>;
