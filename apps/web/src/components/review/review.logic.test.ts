import { scopeThreadRef } from "@concordia/client-runtime/environment";
import { makeThreadRequestsResolvedAnnouncer } from "@concordia/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@concordia/contracts";
import { describe, expect, it } from "vite-plus/test";

import { useComposerDraftStore } from "../../composerDraftStore";
import type { PendingUserInput } from "../../session-logic";
import { pendingReview } from "./review.logic";
import { readReviewDraft, reviewDraftKey, updateReviewItemDraft } from "./reviewDrafts";

const threadRef = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));
const requestId = RuntimeRequestId.make("request");

describe.each(["live", "message"] as const)("a request the agent waits on by %s", (capability) => {
  const ask = (
    questions: ReadonlyArray<Partial<PendingUserInput["questions"][number]>>,
  ): PendingUserInput => ({
    requestId,
    createdAt: "2026-12-23T00:00:00.000Z",
    responseCapability: capability,
    dismissible: false,
    questions: questions.map((question, index) => ({
      id: `q${index}`,
      header: `Item ${index}`,
      question: "Is it clear?",
      options: [{ label: "A", description: "Costs 40 dollars a month", preview: "![a](/a.png)" }],
      multiSelect: false,
      ...question,
    })),
  });

  it("keeps the question card when its questions only contain links and pictures", () => {
    const questions = [
      { question: "Which host? See https://example.com/pricing" },
      { question: "Is the card clear? ![The card](/repo/card.png)" },
    ];
    expect(pendingReview(ask(questions), threadRef)).toBeUndefined();
  });

  it("opens the review window for questions marked as a review", () => {
    const review = { pieces: [{ _tag: "web" as const, url: "https://example.com/" }] };
    expect(pendingReview(ask([{ review }, { review }]), threadRef)?.questions).toMatchObject([
      review,
      review,
    ]);
  });
});

it.each([
  { how: "the agent stops", closed: { status: "cancelled" as const }, text: "Bigger\nToo dark" },
  {
    how: "another device sent the answers",
    closed: { status: "resolved" as const, answers: { card: "Verdict: Good\nComment: Bigger" } },
    text: "Too dark",
  },
])("moves unsent review text to the message field when $how", ({ closed, text }) => {
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  const key = reviewDraftKey(threadRef, requestId);
  const item = { id: "card", header: "The card" };
  updateReviewItemDraft(key, item, (draft) => ({ ...draft, verdict: "Good", comment: "Bigger" }));
  updateReviewItemDraft(key, item, (draft) => ({
    ...draft,
    pins: [{ id: "pin", piece: 0, x: 0, y: 0, comment: "Too dark" }],
  }));
  const announce = makeThreadRequestsResolvedAnnouncer(threadRef.environmentId, threadRef.threadId);
  announce([{ id: requestId, status: "pending" }]);
  expect(readReviewDraft(key).items.card?.comment).toBe("Bigger");
  announce([{ id: requestId, ...closed }]);
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(
    `The card:\n${text}`,
  );
  expect(readReviewDraft(key).items).toEqual({});
});
