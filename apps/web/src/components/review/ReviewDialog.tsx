import { type ModelSelection, REVIEW_MAX_PINS, type ReviewPiece } from "@concordia/contracts";
import { type M, T, msg, part, plural, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CircleIcon,
  ListIcon,
  PencilLineIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { isEditableFocused } from "../../lib/editableFocus";
import { composerFloatingLayerProps } from "../chat/composerEventScope";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Kbd } from "../ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import {
  draftAnswer,
  nextOpenItem,
  type Review,
  type ReviewItemState,
  type ReviewQuestion,
  reviewItemState,
  sentReviewAnswer,
} from "./review.logic";
import {
  newReviewPin,
  reviewDraftKey,
  type ReviewItemDraft,
  type ReviewPinDraft,
  setReviewCurrentItem,
  updateReviewItemDraft,
  useReviewDraft,
} from "./reviewDrafts";
import {
  ReviewAsk,
  ReviewCommentField,
  ReviewPinList,
  ReviewSentAnswer,
  ReviewVerdicts,
} from "./ReviewPanel";
import type { CompareMode } from "./ReviewPictures";
import { ReviewPieceView } from "./ReviewPieces";
import { useReviewActions } from "./useReviewActions";
import { useReviewPictureCounts } from "./useReviewPictureCounts";

const NO_PINS: ReadonlyArray<ReviewPinDraft> = [];

function pieceName(piece: ReviewPiece, m: M): string {
  switch (piece._tag) {
    case "picture":
      return m(msg("Picture"));
    case "compare":
      return m(msg("Before and after"));
    case "web":
      return m(msg("Page"));
    case "text":
      return m(msg({ context: "something to read" })`Text`);
    case "file":
      return piece.path.split(/[\\/]/).at(-1) ?? m(msg("File"));
    case "diff":
      return m(msg("Changes"));
  }
}

function StateIcon({ state }: { readonly state: ReviewItemState }) {
  if (state === "sent") return <CheckIcon aria-hidden className="size-4 text-muted-foreground" />;
  if (state === "ready") return <PencilLineIcon aria-hidden className="size-4 text-primary" />;
  return <CircleIcon aria-hidden className="size-4 text-muted-foreground/60" />;
}

function useStateLabel() {
  const gt = useGT();
  return (
    review: Review,
    question: ReviewQuestion,
    state: ReviewItemState,
    draft?: ReviewItemDraft,
  ) => {
    const verdict = state === "sent" ? sentReviewAnswer(review, question).verdict : draft?.verdict;
    if (state === "open") return review.pending ? gt`Open` : gt`Not answered`;
    return verdict ?? gt`Comment only`;
  };
}

export default function ReviewDialog({
  review,
  replies,
  savedModel,
  onClose,
}: {
  readonly review: Review;
  readonly replies: ReadonlyArray<string>;
  readonly savedModel: ModelSelection | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const stateLabel = useStateLabel();
  const narrow = useMediaQuery("max-md");
  const actions = useReviewActions(review, savedModel);
  const draftKey = reviewDraftKey(review.threadRef, review.requestId);
  const draft = useReviewDraft(draftKey);
  const pictureCounts = useReviewPictureCounts(review);
  const states = review.questions.map((question, index) =>
    reviewItemState(review, question.id, draft.items[question.id], pictureCounts[index] ?? 0),
  );
  const count = review.questions.length;
  const [viewed, setViewed] = useState(0);
  // An open review remembers its place in the drafts; a closed one starts at its first item.
  const remembered = review.questions.findIndex((question) => question.id === draft.current);
  const firstOpen = states.findIndex((state) => state === "open");
  // Held, or answering the first item would move on to the next one under the user's hands.
  const [start] = useState(() => Math.max(firstOpen, 0));
  const index =
    review.pending === undefined
      ? Math.min(viewed, count - 1)
      : remembered >= 0
        ? remembered
        : start;
  const question = review.questions[index]!;
  const itemDraft = draft.items[question.id];
  const state = states[index]!;
  const editable = review.pending !== undefined && state !== "sent";
  const [pane, setPane] = useState<"item" | "overview" | "list">("item");
  const [pieceIndex, setPieceIndex] = useState(0);
  const [selectedPin, setSelectedPin] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<CompareMode | null>(null);
  // Next to each other is easier to judge, but only with room for two large pictures.
  const wide = useMediaQuery("2xl");
  const shownCompareMode = compareMode ?? (wide ? "side" : "over");
  const popupRef = useRef<HTMLDivElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);

  const answered = states.filter((entry) => entry !== "open").length;
  const ready = review.questions.filter((_, position) => states[position] === "ready");
  const nextOpen = nextOpenItem(states, index);
  const piece = question.pieces[Math.min(pieceIndex, question.pieces.length - 1)]!;
  const sentAnswer = state === "sent" ? sentReviewAnswer(review, question) : undefined;
  const pins =
    sentAnswer === undefined
      ? (itemDraft?.pins ?? NO_PINS)
      : (sentAnswer.pins ?? []).map((pin, position) => ({ ...pin, id: String(position) }));

  const show = (next: number) => {
    const target = review.questions[(next + count) % count];
    if (target === undefined) return;
    if (review.pending === undefined) setViewed((next + count) % count);
    else setReviewCurrentItem(draftKey, target.id);
    setPieceIndex(0);
    setSelectedPin(null);
    setPane("item");
    popupRef.current?.focus({ preventScroll: true });
  };
  const goOn = () => {
    if (nextOpen === undefined) setPane("overview");
    else show(nextOpen);
  };
  const chooseVerdict = (verdict: string) => {
    if (!editable || actions.busy) return;
    updateReviewItemDraft(draftKey, question, ({ verdict: current, ...item }) =>
      current === verdict ? item : { ...item, verdict },
    );
  };
  const send = async () => {
    const complete = states.every((entry) => entry !== "open");
    if (!(await actions.send(ready.map(({ id }) => id)))) return;
    if (complete) onClose();
    else if (firstOpen >= 0) show(firstOpen);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey) return;
    const { target } = event;
    if (!(target instanceof Element) || !popupRef.current?.contains(target)) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      if (review.pending === undefined) return;
      event.preventDefault();
      if (pane !== "overview") goOn();
      else if (ready.length > 0 && !actions.busy) void send();
      return;
    }
    if (event.ctrlKey || event.metaKey || isEditableFocused(target)) return;
    if (target.matches('input[type="range"]')) return;
    const digit = /^[1-9]$/.test(event.key) ? Number(event.key) : 0;
    if (event.key === "ArrowRight" || event.key === "j") show(index + 1);
    else if (event.key === "ArrowLeft" || event.key === "k") show(index - 1);
    else if (event.key === "c" && editable && pane === "item") commentRef.current?.focus();
    else if (event.key === "x" && piece._tag === "compare" && pane === "item") {
      setCompareMode(shownCompareMode === "side" ? "over" : "side");
    } else if (digit > 0 && pane === "item" && question.options[digit - 1] && editable) {
      chooseVerdict(question.options[digit - 1]!.label);
    } else return;
    event.preventDefault();
  };

  const commentField = (
    <ReviewCommentField
      key={`comment:${question.id}`}
      review={review}
      question={question}
      draftKey={draftKey}
      draft={itemDraft}
      actions={actions}
      commentRef={commentRef}
      narrow={narrow}
    />
  );
  const verdicts = (
    <ReviewVerdicts
      question={question}
      verdict={itemDraft?.verdict}
      narrow={narrow}
      disabled={actions.busy}
      onVerdict={chooseVerdict}
    />
  );
  const pinList = (
    <ReviewPinList
      question={question}
      draftKey={draftKey}
      draft={itemDraft}
      actions={actions}
      selectedPin={selectedPin}
      onSelectPin={setSelectedPin}
    />
  );
  const askField = (
    <ReviewAsk
      key={`ask:${question.id}`}
      review={review}
      question={question}
      draftKey={draftKey}
      draft={itemDraft}
      actions={actions}
      replies={replies}
    />
  );
  const heading = (
    <div className="flex flex-col gap-1">
      <h2
        className="text-base leading-snug font-semibold wrap-anywhere md:text-lg"
        dir={textDirection(question.header)}
      >
        {question.header}
      </h2>
      <p
        className="max-h-[30dvh] overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere md:text-base"
        dir={textDirection(question.question)}
      >
        {question.question}
      </p>
    </div>
  );
  const error = actions.error ? (
    <p role="alert" className="text-sm text-destructive-foreground">
      {actions.error}
    </p>
  ) : null;

  const list = (
    <nav aria-label={gt`Things to review`} className="min-h-0 flex-1 overflow-y-auto p-2">
      <ol className="flex flex-col gap-0.5">
        {review.questions.map((entry, position) => (
          <li key={entry.id}>
            <button
              type="button"
              ref={position === index ? scrollToCurrent : undefined}
              aria-current={position === index && pane === "item" ? "true" : undefined}
              className={cn(
                "flex min-h-11 w-full cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                position === index && pane !== "overview" ? "bg-accent" : "hover:bg-accent/50",
              )}
              onClick={() => show(position)}
            >
              <span className="flex h-5 shrink-0 items-center">
                <StateIcon state={states[position]!} />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "line-clamp-2 wrap-anywhere",
                    states[position] === "open" && "font-medium",
                  )}
                  dir={textDirection(entry.header)}
                >
                  {entry.header}
                </span>
                <span
                  className={cn(
                    "block truncate text-xs text-muted-foreground",
                    states[position] === "open" && "sr-only",
                  )}
                >
                  {stateLabel(review, entry, states[position]!, draft.items[entry.id])}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );

  const progress =
    review.pending === undefined
      ? gt`Answered ${{ answered }} of ${{ count }}`
      : gt`${{ answered }} of ${{ count }} answered`;
  const sendButton =
    review.pending !== undefined && pane !== "overview" ? (
      <Button
        size={narrow ? "default" : "sm"}
        variant={nextOpen === undefined && state !== "open" ? "default" : "outline"}
        disabled={ready.length === 0}
        onClick={() => setPane("overview")}
      >
        <T>Check and send</T>
      </Button>
    ) : null;

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.reason === "escape-key") {
          const active = popupRef.current?.ownerDocument.activeElement;
          // Escape first leaves the field or the overview, so typing never closes the review.
          if (active && isEditableFocused(active) && popupRef.current?.contains(active)) {
            details.cancel();
            popupRef.current.focus({ preventScroll: true });
            return;
          }
          if (pane !== "item") {
            details.cancel();
            setPane("item");
            return;
          }
        }
        onClose();
      }}
    >
      <DialogPopup
        {...composerFloatingLayerProps}
        ref={popupRef}
        variant="workspace"
        showCloseButton={false}
        initialFocus={popupRef}
        data-review-dialog
        onKeyDown={onKeyDown}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 md:px-4">
          {narrow && count > 1 ? (
            <Button
              size="default"
              variant="ghost"
              aria-expanded={pane === "list"}
              aria-label={gt`Item ${{ number: index + 1 }} of ${{ count }}, show all`}
              onClick={() => setPane(pane === "list" ? "item" : "list")}
            >
              <ListIcon aria-hidden />
              <span className="tabular-nums">
                {index + 1}/{count}
              </span>
            </Button>
          ) : null}
          <DialogTitle className="sr-only">
            <T>Review</T>
          </DialogTitle>
          {narrow ? null : (
            <span aria-hidden className="text-sm font-semibold">
              <T>Review</T>
            </span>
          )}
          <p
            className={cn(
              "min-w-0 flex-1 truncate text-sm text-muted-foreground",
              narrow && "text-xs",
            )}
            aria-live="polite"
          >
            {progress}
          </p>
          <Button
            size={narrow ? "icon" : "icon-sm"}
            variant="ghost-muted"
            aria-label={gt`Previous item`}
            aria-keyshortcuts="ArrowLeft"
            disabled={count < 2}
            onClick={() => show(index - 1)}
          >
            <ArrowLeftIcon className="rtl:-scale-x-100" />
          </Button>
          <Button
            size={narrow ? "icon" : "icon-sm"}
            variant="ghost-muted"
            aria-label={gt`Next item`}
            aria-keyshortcuts="ArrowRight"
            disabled={count < 2}
            onClick={() => show(index + 1)}
          >
            <ArrowRightIcon className="rtl:-scale-x-100" />
          </Button>
          {narrow ? null : sendButton}
          <Button
            size={narrow ? "icon" : "icon-sm"}
            variant="ghost-muted"
            aria-label={
              review.pending === undefined
                ? gt({ context: "button, closes the dialog" })`Close`
                : gt`Close and keep my answers here`
            }
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </header>
        {pane === "list" ? (
          list
        ) : (
          <div className="flex min-h-0 flex-1 max-md:flex-col">
            {narrow || count === 1 ? null : (
              <div className="flex w-52 shrink-0 flex-col border-e border-border xl:w-60">
                {list}
              </div>
            )}
            {pane === "overview" ? (
              <ReviewOverview
                review={review}
                states={states}
                drafts={draft.items}
                pictureCounts={pictureCounts}
                busy={actions.busy}
                error={error}
                onShow={show}
                onBack={() => setPane("item")}
                onSend={() => void send()}
                onCloseReview={async () => {
                  if (await actions.close()) onClose();
                }}
              />
            ) : (
              <>
                {narrow ? <div className="shrink-0 px-4 py-2.5">{heading}</div> : null}
                <div
                  key={question.id}
                  className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/40 max-md:border-y max-md:border-border"
                >
                  {question.pieces.length > 1 ? (
                    <div className="flex shrink-0 overflow-x-auto px-3 pt-2 [scrollbar-width:none]">
                      <ToggleGroup
                        value={[String(pieceIndex)]}
                        onValueChange={(value) => {
                          if (value[0] !== undefined) setPieceIndex(Number(value[0]));
                        }}
                        aria-label={gt`Parts of this item`}
                      >
                        {question.pieces.map((entry, position) => (
                          // oxlint-disable-next-line react/no-array-index-key -- An item's pieces are fixed and can repeat.
                          <ToggleGroupItem key={position} value={String(position)}>
                            {position + 1}. {pieceName(entry, m)}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </div>
                  ) : null}
                  {piece.caption ? (
                    <p
                      className="shrink-0 px-4 pt-2 text-sm text-muted-foreground"
                      dir={textDirection(piece.caption)}
                    >
                      {piece.caption}
                    </p>
                  ) : null}
                  <ReviewPieceView
                    key={pieceIndex}
                    threadRef={review.threadRef}
                    piece={piece}
                    index={Math.min(pieceIndex, question.pieces.length - 1)}
                    title={question.header}
                    narrow={narrow}
                    compareMode={shownCompareMode}
                    onCompareMode={setCompareMode}
                    pieces={question.pieces}
                    onPiece={setPieceIndex}
                    pins={{
                      pins,
                      selected: selectedPin,
                      onSelect: setSelectedPin,
                      onAdd:
                        editable && pins.length < REVIEW_MAX_PINS
                          ? (spot) => {
                              const pin = newReviewPin(spot);
                              updateReviewItemDraft(draftKey, question, (item) => ({
                                ...item,
                                pins: [...(item.pins ?? []), pin],
                              }));
                              setSelectedPin(pin.id);
                            }
                          : undefined,
                    }}
                  />
                </div>
                {narrow ? (
                  <div className="flex max-h-[48dvh] shrink-0 flex-col gap-2.5 overflow-y-auto px-4 pt-3 pb-3">
                    {editable ? (
                      <>
                        {askField}
                        {pinList}
                        {commentField}
                        {error}
                        {verdicts}
                        <div className="flex gap-2 *:flex-1">
                          {sendButton}
                          {nextOpen === undefined ? null : (
                            <Button onClick={goOn}>
                              <T>Next open item</T>
                            </Button>
                          )}
                        </div>
                      </>
                    ) : state === "sent" ? (
                      <ReviewSentAnswer review={review} question={question} />
                    ) : (
                      <NotAnswered />
                    )}
                  </div>
                ) : (
                  <aside className="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-s border-border p-4 xl:w-80">
                    {heading}
                    {editable ? (
                      <>
                        {verdicts}
                        {commentField}
                        {pinList}
                        {askField}
                        {error}
                        <div className="mt-auto flex flex-col">
                          <Button
                            variant="outline"
                            aria-keyshortcuts="Control+Enter"
                            onClick={goOn}
                          >
                            {nextOpen === undefined ? <T>Check and send</T> : <T>Next open item</T>}
                            <Kbd aria-hidden>Ctrl+Enter</Kbd>
                          </Button>
                        </div>
                      </>
                    ) : state === "sent" ? (
                      <ReviewSentAnswer review={review} question={question} />
                    ) : (
                      <NotAnswered />
                    )}
                  </aside>
                )}
              </>
            )}
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function scrollToCurrent(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest" });
}

function NotAnswered() {
  return (
    <p className="text-sm text-muted-foreground">
      <T>The review was closed before this item was answered.</T>
    </p>
  );
}

function ReviewOverview({
  review,
  states,
  drafts,
  pictureCounts,
  busy,
  error,
  onShow,
  onBack,
  onSend,
  onCloseReview,
}: {
  readonly review: Review;
  readonly states: ReadonlyArray<ReviewItemState>;
  readonly drafts: Readonly<Record<string, ReviewItemDraft>>;
  readonly pictureCounts: ReadonlyArray<number>;
  readonly busy: boolean;
  readonly error: React.ReactNode;
  readonly onShow: (index: number) => void;
  readonly onBack: () => void;
  readonly onSend: () => void;
  readonly onCloseReview: () => Promise<void>;
}) {
  const gt = useGT();
  const stateLabel = useStateLabel();
  const ready = states.filter((state) => state === "ready").length;
  const open = states.filter((state) => state === "open").length;
  const groups = [
    { state: "open", title: gt`Still open` },
    { state: "ready", title: gt`Ready to send` },
    { state: "sent", title: gt`Already sent` },
  ] as const;
  return (
    <section
      aria-label={gt`Before you send`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both"
    >
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">
            {open === 0
              ? gt`Everything has an answer`
              : gt`${plural(
                  { open },
                  {
                    one: part`${{ open }} item is still open`,
                    other: part`${{ open }} items are still open`,
                  },
                )}`}
          </h2>
          <p className="text-sm text-muted-foreground">
            {open === 0 ? (
              <T>The agent gets all your answers together.</T>
            ) : (
              <T>You can send the others now. Open items stay here until you answer them.</T>
            )}
          </p>
        </div>
        {groups.map(({ state, title }) =>
          states.includes(state) ? (
            <div key={state} className="flex flex-col gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {review.questions.map((question, index) => {
                  if (states[index] !== state) return null;
                  const draft = drafts[question.id];
                  const answer =
                    state === "sent" ? sentReviewAnswer(review, question) : draftAnswer(draft);
                  const marks = answer.pins?.length ?? 0;
                  const pictures = state === "ready" ? (pictureCounts[index] ?? 0) : 0;
                  return (
                    <li key={question.id}>
                      <button
                        type="button"
                        className="flex min-h-11 w-full cursor-pointer items-start gap-3 px-3 py-2.5 text-start text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        onClick={() => onShow(index)}
                      >
                        <span className="flex h-5 shrink-0 items-center">
                          <StateIcon state={state} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block wrap-anywhere">{question.header}</span>
                          {answer.comment ? (
                            <span className="line-clamp-2 text-muted-foreground wrap-anywhere">
                              {answer.comment}
                            </span>
                          ) : null}
                          {marks > 0 ? (
                            <span className="block text-muted-foreground">
                              {gt`${plural(
                                { marks },
                                {
                                  one: part`${{ marks }} pinned comment`,
                                  other: part`${{ marks }} pinned comments`,
                                },
                              )}`}
                            </span>
                          ) : null}
                          {pictures > 0 ? (
                            <span className="block text-muted-foreground">
                              {gt`${plural(
                                { pictures },
                                {
                                  one: part`${{ pictures }} picture`,
                                  other: part`${{ pictures }} pictures`,
                                },
                              )}`}
                            </span>
                          ) : null}
                        </span>
                        <span className="max-w-32 shrink-0 text-end wrap-anywhere">
                          {state === "open" ? null : stateLabel(review, question, state, draft)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null,
        )}
        {error}
      </div>
      <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-popover px-4 pt-3 pb-3 max-sm:*:flex-1">
        {review.pending?.dismissible ? (
          <div className="me-auto max-sm:order-last max-sm:flex max-sm:basis-full max-sm:justify-center">
            <Button
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => void onCloseReview()}
            >
              <T>Close without answering the rest</T>
            </Button>
          </div>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={onBack}>
          <T>Back</T>
        </Button>
        <Button aria-keyshortcuts="Control+Enter" disabled={busy || ready === 0} onClick={onSend}>
          {gt`${plural(
            { ready },
            { one: part`Send ${{ ready }} answer`, other: part`Send ${{ ready }} answers` },
          )}`}
        </Button>
      </footer>
    </section>
  );
}
