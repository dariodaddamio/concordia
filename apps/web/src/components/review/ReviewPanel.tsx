import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, ImagePlusIcon, MessageCircleQuestionIcon, XIcon } from "lucide-react";
import { type RefObject, useRef, useState } from "react";

import { REVIEW_MAX_PINS } from "@concordia/contracts";
import { entryById } from "@concordia/shared/reviewCard";

import { useAssetUrls } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { type ComposerImageAttachment, useComposerThreadDraft } from "../../composerDraftStore";
import { useQuestionAttachmentPreparation } from "../../questionAttachments";
import { PictureSetDialog } from "../media/PictureSetDialog";
import { Button, InlineButton } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { Toggle } from "../ui/toggle";
import { type Review, type ReviewQuestion, sentReviewAnswer } from "./review.logic";
import { type ReviewItemDraft, updateReviewItemDraft } from "./reviewDrafts";
import { addReviewPictures, removeReviewPicture } from "./reviewPictureFiles";
import type { ReviewActions } from "./useReviewActions";
import { reviewPictureTarget } from "./useReviewPictureCounts";

const NO_IMAGES: ReadonlyArray<ComposerImageAttachment> = [];

export interface ReviewPanelProps {
  readonly review: Review;
  readonly question: ReviewQuestion;
  readonly draftKey: string;
  readonly draft: ReviewItemDraft | undefined;
  readonly actions: ReviewActions;
  readonly selectedPin: string | null;
  readonly onSelectPin: (id: string | null) => void;
  readonly commentRef: RefObject<HTMLTextAreaElement | null>;
  /** What the agent told the user after the last question about this item, oldest first. */
  readonly replies: ReadonlyArray<string>;
  /** On a phone the verdicts sit at the bottom, under the thumb. */
  readonly narrow: boolean;
  readonly onVerdict: (verdict: string) => void;
}

export function ReviewVerdicts({
  question,
  verdict,
  narrow,
  disabled,
  onVerdict,
}: {
  readonly question: ReviewQuestion;
  readonly verdict: string | undefined;
  readonly narrow: boolean;
  readonly disabled: boolean;
  readonly onVerdict: (verdict: string) => void;
}) {
  const gt = useGT();
  // Longer verdicts and more than three would be cut off next to each other.
  const row =
    narrow &&
    question.options.length <= 3 &&
    question.options.every((option) => option.label.length <= 12);
  return (
    <div
      role="group"
      aria-label={gt`Verdict`}
      className={cn("grid gap-1.5", row && "grid-flow-col auto-cols-fr")}
    >
      {question.options.map((option, index) => {
        const pressed = verdict === option.label;
        return (
          <Toggle
            key={option.label}
            variant="outline"
            size={row ? "lg" : "multiline"}
            data-review-verdict
            pressed={pressed}
            disabled={disabled}
            aria-keyshortcuts={String(index + 1)}
            className="w-full"
            onPressedChange={() => onVerdict(option.label)}
          >
            {pressed || !row ? (
              <CheckIcon aria-hidden className={cn("text-primary", !pressed && "invisible")} />
            ) : null}
            <span
              className={cn("min-w-0", row ? "truncate" : "flex-1 wrap-anywhere")}
              dir={textDirection(option.label)}
            >
              {option.label}
            </span>
            {!narrow && index < 9 ? <Kbd aria-hidden>{index + 1}</Kbd> : null}
          </Toggle>
        );
      })}
    </div>
  );
}

function ItemPictures({
  review,
  questionId,
  disabled,
}: {
  readonly review: Review;
  readonly questionId: string;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const target = reviewPictureTarget(review, questionId);
  const images = useComposerThreadDraft(target)?.images ?? NO_IMAGES;
  const preparing = useQuestionAttachmentPreparation((state) => state.counts[target] ?? 0);
  if (images.length === 0 && preparing === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={gt`Pictures in your comment`}>
      {images.map((image) => (
        <li key={image.id} className="relative">
          <img
            src={image.previewUrl}
            alt={image.name}
            className="size-16 rounded-md border border-border object-cover"
          />
          <div className="absolute -end-2 -top-2">
            <Button
              size="icon-xs-pill"
              variant="secondary"
              aria-label={gt`Remove ${{ name: image.name }}`}
              disabled={disabled}
              onClick={() => removeReviewPicture(target, image)}
            >
              <XIcon />
            </Button>
          </div>
        </li>
      ))}
      {preparing > 0 ? (
        <li className="grid size-16 place-items-center rounded-md border border-border">
          <Spinner />
        </li>
      ) : null}
    </ul>
  );
}

export function ReviewCommentField({
  review,
  question,
  draftKey,
  draft,
  actions,
  commentRef,
  narrow,
}: Omit<ReviewPanelProps, "selectedPin" | "onSelectPin" | "replies" | "onVerdict">) {
  const gt = useGT();
  const m = useMessages();
  const fileRef = useRef<HTMLInputElement>(null);
  const addFiles = (files: ReadonlyArray<File>) =>
    void addReviewPictures({
      target: reviewPictureTarget(review, question.id),
      environmentId: review.threadRef.environmentId,
      files,
      m,
    });
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Textarea
          ref={commentRef}
          rows={narrow ? 1 : 3}
          maxLength={20_000}
          value={draft?.comment ?? ""}
          aria-label={gt`Comment on ${{ title: question.header }}`}
          aria-keyshortcuts="C"
          placeholder={gt`Comment, or paste a picture`}
          disabled={actions.busy}
          onChange={(event) => {
            const comment = event.target.value;
            updateReviewItemDraft(draftKey, question, (item) => ({ ...item, comment }));
          }}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            // Office apps put a picture of the copied text next to the text itself.
            if (files.length === 0 || event.clipboardData.getData("text/plain")) return;
            event.preventDefault();
            addFiles(files);
          }}
        />
        <div className="absolute end-1 bottom-1">
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Add a picture to your comment`}
            disabled={actions.busy}
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlusIcon />
          </Button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            addFiles([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
      <ItemPictures review={review} questionId={question.id} disabled={actions.busy} />
    </div>
  );
}

export function ReviewPinList({
  question,
  draftKey,
  draft,
  actions,
  selectedPin,
  onSelectPin,
}: Pick<
  ReviewPanelProps,
  "question" | "draftKey" | "draft" | "actions" | "selectedPin" | "onSelectPin"
>) {
  const gt = useGT();
  const pins = draft?.pins ?? [];
  if (pins.length === 0) return null;
  const count = REVIEW_MAX_PINS;
  return (
    <ol className="flex flex-col gap-2" aria-label={gt`Pinned comments`}>
      {pins.length >= count ? (
        <li role="status" className="text-xs text-muted-foreground">
          {gt`An item holds up to ${{ count }} pinned comments. Remove one to add another.`}
        </li>
      ) : null}
      {pins.map((pin, index) => {
        const number = index + 1;
        return (
          <li key={pin.id} className="flex items-start gap-2">
            <PinNumber number={number} />
            <div className="min-w-0 flex-1">
              <Textarea
                // A pin is placed to be described, so its field takes the focus.
                ref={selectedPin === pin.id ? focusField : undefined}
                size="sm"
                rows={1}
                maxLength={4000}
                value={pin.comment}
                aria-label={gt`Pinned comment ${{ number }}`}
                placeholder={gt`What about this spot?`}
                disabled={actions.busy}
                onFocus={() => {
                  if (selectedPin !== pin.id) onSelectPin(pin.id);
                }}
                onChange={(event) => {
                  const comment = event.target.value;
                  updateReviewItemDraft(draftKey, question, (item) => ({
                    ...item,
                    pins: (item.pins ?? []).map((entry) =>
                      entry.id === pin.id ? { ...entry, comment } : entry,
                    ),
                  }));
                }}
              />
            </div>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Remove pinned comment ${{ number }}`}
              disabled={actions.busy}
              onClick={() => {
                onSelectPin(null);
                updateReviewItemDraft(draftKey, question, (item) => ({
                  ...item,
                  pins: (item.pins ?? []).filter((entry) => entry.id !== pin.id),
                }));
              }}
            >
              <XIcon />
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

function focusField(field: HTMLTextAreaElement | null) {
  field?.focus();
}

function PinNumber({ number }: { readonly number: number }) {
  return (
    <span
      aria-hidden
      className="mt-1 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
    >
      {number}
    </span>
  );
}

export function ReviewAsk({
  review,
  question,
  draftKey,
  draft,
  actions,
  replies,
}: Pick<ReviewPanelProps, "review" | "question" | "draftKey" | "draft" | "actions" | "replies">) {
  const gt = useGT();
  const text = draft?.question ?? "";
  const [opened, setOpened] = useState(false);
  const open = opened || text.length > 0;
  const asked = review.pending?.previousClarification;
  const askedHere = asked?.questionId === question.id ? asked.text : undefined;
  const earlierReplies = replies.slice(0, -1);
  const lastReply = replies.at(-1);
  if (review.pending?.supportsClarification !== true) return null;
  const setText = (next: string) =>
    updateReviewItemDraft(draftKey, question, (item) => ({ ...item, question: next }));
  const ask = async () => {
    if (!text.trim() || !(await actions.ask(question.id, text))) return;
    setText("");
    setOpened(false);
  };
  return (
    <div className="flex flex-col gap-2 text-sm">
      {askedHere === undefined ? null : (
        <div aria-live="polite" className="space-y-1 rounded-md bg-muted/50 px-2.5 py-2 text-xs">
          <p className="wrap-anywhere">
            <span className="font-medium">
              <T>You asked</T>
            </span>{" "}
            {askedHere}
          </p>
          {lastReply === undefined ? (
            <p className="text-muted-foreground">
              <T>The agent answers here and in the chat.</T>
            </p>
          ) : (
            <div className="flex max-h-48 flex-col gap-1">
              {earlierReplies.length > 0 ? (
                <div className="max-h-22.5 shrink-0 space-y-1 overflow-y-auto">
                  {earlierReplies.map((text) => (
                    <p key={text} className="whitespace-pre-wrap wrap-anywhere">
                      {text}
                    </p>
                  ))}
                </div>
              ) : null}
              <p className="min-h-0 overflow-y-auto whitespace-pre-wrap wrap-anywhere">
                {lastReply}
              </p>
            </div>
          )}
        </div>
      )}
      {open ? (
        <div className="flex flex-col gap-1.5">
          <Textarea
            size="sm"
            rows={2}
            maxLength={2000}
            autoFocus={opened}
            value={text}
            aria-label={gt`Question about ${{ title: question.header }}`}
            placeholder={gt`What do you want to know first?`}
            disabled={actions.busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
              event.preventDefault();
              event.stopPropagation();
              void ask();
            }}
          />
          <div className="flex justify-end gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setText("");
                setOpened(false);
              }}
            >
              <T>Cancel</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!text.trim() || actions.busy}
              onClick={() => void ask()}
            >
              <T>Ask</T>
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <InlineButton tone="muted" touchTarget="padded" onClick={() => setOpened(true)}>
            <MessageCircleQuestionIcon aria-hidden className="size-3.5" />
            <T>Ask a question first</T>
          </InlineButton>
        </div>
      )}
    </div>
  );
}

/** What was sent for an item. It can't change any more, because the agent already works with it. */
export function ReviewSentAnswer({
  review,
  question,
}: {
  readonly review: Review;
  readonly question: ReviewQuestion;
}) {
  const gt = useGT();
  const answer = sentReviewAnswer(review, question);
  const files = entryById(review.sent?.attachmentsByQuestionId, question.id) ?? [];
  const urls = useAssetUrls(
    review.threadRef.environmentId,
    files.map((file) => ({ _tag: "attachment" as const, attachmentId: file.id })),
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  const pictures = files.flatMap((file, index) =>
    file.type === "image" && urls[index]
      ? [
          {
            key: file.id,
            name: file.name,
            mimeType: file.mimeType,
            resource: { _tag: "attachment" as const, attachmentId: file.id },
            src: urls[index],
          },
        ]
      : [],
  );
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="flex items-center gap-1.5 font-medium">
        <CheckIcon aria-hidden className="size-4 text-primary" />
        {answer.verdict ?? gt`Comment only`}
      </p>
      {answer.comment ? (
        <p className="whitespace-pre-wrap wrap-anywhere" dir={textDirection(answer.comment)}>
          {answer.comment}
        </p>
      ) : null}
      {answer.pins?.length ? (
        <ol className="flex flex-col gap-2" aria-label={gt`Pinned comments`}>
          {answer.pins.map((pin, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- Sent pins are fixed and keep their order.
            <li key={index} className="flex items-start gap-2">
              <PinNumber number={index + 1} />
              <span className="pt-1 whitespace-pre-wrap wrap-anywhere">
                {pin.comment || gt`Marked without a comment`}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {files.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {files.map((file, index) =>
            file.type === "image" && urls[index] ? (
              <button
                key={file.id}
                type="button"
                aria-label={gt`Preview ${{ name: file.name }}`}
                className="cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => setExpanded(file.id)}
              >
                <img
                  src={urls[index]}
                  alt=""
                  className="size-16 rounded-md border border-border object-cover"
                />
              </button>
            ) : (
              <a
                key={file.id}
                href={urls[index] ?? undefined}
                target="_blank"
                rel="noreferrer"
                className="text-xs underline"
              >
                {file.name}
              </a>
            ),
          )}
        </div>
      ) : null}
      {expanded === null ? null : (
        <PictureSetDialog
          environmentId={review.threadRef.environmentId}
          pictures={pictures}
          openedAt={expanded}
          onClose={() => setExpanded(null)}
        />
      )}
    </div>
  );
}
