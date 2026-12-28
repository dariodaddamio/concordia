import type { FeedbackSendError } from "@concordia/contracts";
import { feedbackBody, feedbackFileUrl, newFeedbackIssueUrl } from "@concordia/shared/feedback";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { AppWindowIcon, ChevronRightIcon, GlobeIcon, ImagePlusIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { useFeedbackServersKey } from "../../state/feedback";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogAction,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import {
  activeMentions,
  feedbackRepository,
  isFeedbackDraftEmpty,
  MAX_CHATS_WITH_MESSAGES,
  MAX_PICTURES,
  outgoingFeedback,
  readableFeedback,
  type DraftMention,
  type FeedbackDraft,
} from "./feedback.logic";
import {
  addChatMessages,
  addPictures,
  addReport,
  closeFeedback,
  findFeedbackTarget,
  removeReport,
  saveFeedbackFile,
  sendFeedback,
} from "./feedbackActions";
import { clearFeedbackDraft, editFeedbackDraft, useFeedbackStore } from "./feedbackDraftStore";
import { FeedbackPictures } from "./FeedbackPictures";
import { FeedbackTextBox } from "./FeedbackTextBox";

const FAILURES: Record<FeedbackSendError["reason"] | "unknown", string> = {
  "signed-out": msg("GitHub did not accept the sign-in."),
  "no-access": msg("Your GitHub account may not write there."),
  "visibility-changed": msg(
    "Who can read it has changed since you opened this. Look again before you send.",
  ),
  "rate-limited": msg("GitHub asks to wait a while."),
  unreachable: msg("GitHub could not be reached."),
  refused: msg("GitHub refused it."),
  unknown: msg("The connection was lost."),
};

export function FeedbackDialogHost() {
  const open = useFeedbackStore((state) => state.request !== null);
  return (
    <DialogWindow open={open} onWindowClosed={closeFeedback}>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) closeFeedback();
        }}
      >
        <FeedbackPopup />
      </Dialog>
    </DialogWindow>
  );
}

function FeedbackPopup() {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draft = useFeedbackStore((state) => state.draft);
  const sentUrl = useFeedbackStore((state) => state.sentUrl);
  return (
    <DialogPopup className="max-w-xl" initialFocus={textareaRef}>
      {sentUrl !== null ? (
        <Thanks url={sentUrl} />
      ) : draft === null ? null : (
        <FeedbackForm draft={draft} textareaRef={textareaRef} />
      )}
    </DialogPopup>
  );
}

function Thanks({ url }: { readonly url: string }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Thank you</T>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <p className="text-sm" role="status">
          <T>Your feedback has arrived. Answers and questions come on its page.</T>
        </p>
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="outline"
          render={<a href={url} target="_blank" rel="noreferrer noopener" />}
        >
          <T>Open it on GitHub</T>
        </Button>
        <DialogAction onClick={closeFeedback}>
          <T context="button, closes a finished dialog">Done</T>
        </DialogAction>
      </DialogFooter>
    </>
  );
}

function FeedbackForm({
  draft,
  textareaRef,
}: {
  readonly draft: FeedbackDraft;
  readonly textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const gt = useGT();
  const reportId = useId();
  const servers = useFeedbackServersKey();
  const target = useFeedbackStore((state) => state.target);
  const sending = useFeedbackStore((state) => state.sending);
  const collecting = useFeedbackStore((state) => state.collecting);
  const failure = useFeedbackStore((state) => state.failure);
  const windowPicture = useFeedbackStore((state) => state.request?.windowPicture ?? null);
  const messages = useMessages();
  const [windowPictureAdded, setWindowPictureAdded] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- asks the connected servers again when one comes or goes
  useEffect(() => {
    void findFeedbackTarget(servers);
  }, [servers]);

  const outgoing = outgoingFeedback(draft);
  const empty = outgoing.text === "";
  const picturesRefused =
    target?.status === "ready" && target.acceptsPictures === false && draft.pictures.length > 0;
  const ready = target?.status === "ready" && !picturesRefused;
  const repository = feedbackRepository(target?.repository ?? "");
  const mayAct = !empty && !collecting && !sending;
  const submit = () => {
    if (mayAct && ready) void sendFeedback(draft);
  };
  const addFiles = (files: FileList | null) => {
    if (files === null || files.length === 0 || sending) return false;
    void addPictures(draft.id, [...files]);
    return true;
  };
  const maySend = ready || target === null;
  const discard =
    isFeedbackDraftEmpty(draft) || sending ? null : (
      <Button size={maySend ? "default" : "sm"} variant="ghost" onClick={clearFeedbackDraft}>
        <T context="verb, deletes the draft">Discard</T>
      </Button>
    );
  const chats = activeMentions(draft).filter(({ thread }) => thread !== undefined);
  const full = draft.pictures.length >= MAX_PICTURES;

  return (
    <div
      className="contents"
      onPaste={(event) => {
        if (addFiles(event.clipboardData.files)) event.preventDefault();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        addFiles(event.dataTransfer.files);
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>Send feedback</T>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <FeedbackTextBox
          draft={draft}
          disabled={sending}
          textareaRef={textareaRef}
          onSubmit={submit}
        />
        {chats.map((chat) => (
          <ChatMessagesTick
            key={chat.token}
            draft={draft}
            chat={chat}
            disabled={
              sending ||
              (chat.messages === undefined &&
                chats.filter(({ messages }) => messages !== undefined).length >=
                  MAX_CHATS_WITH_MESSAGES)
            }
          />
        ))}
        <FeedbackPictures draft={draft} disabled={sending} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {windowPicture === null ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={sending || full}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlusIcon />
                <T>Add pictures</T>
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                aria-label={gt`Add pictures`}
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={sending || full || windowPictureAdded}
              onClick={() => {
                setWindowPictureAdded(true);
                void addPictures(draft.id, [windowPicture]);
              }}
            >
              <AppWindowIcon />
              <T>Add a picture of this window</T>
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            <T>Paste or drop pictures. Type @ for a chat, an issue or a file.</T>
          </span>
        </div>
        <div className="space-y-3 border-t pt-4">
          <label htmlFor={reportId} className="flex items-start gap-2.5 text-sm">
            <span className="flex h-5 items-center">
              <Checkbox
                id={reportId}
                checked={draft.report !== null || collecting}
                disabled={sending}
                onCheckedChange={(checked) => {
                  if (checked) void addReport();
                  else removeReport(draft.id);
                }}
              />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <T>What happened just now</T>
                {collecting ? <Spinner size="sm" /> : null}
              </span>
              <span className="block text-xs text-muted-foreground">
                <T>
                  Versions, the page you were on and the errors of the last ten minutes. No
                  sign-ins, messages or files.
                </T>
              </span>
            </span>
          </label>
          {empty ? null : (
            <details className="group/preview text-sm">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 transition-transform group-open/preview:rotate-90 motion-reduce:transition-none"
                />
                <T>Read exactly what will be sent</T>
              </summary>
              <pre
                data-testid="feedback-preview"
                className="mt-2 max-h-64 overflow-auto rounded-lg border bg-background p-3 text-xs whitespace-pre-wrap wrap-anywhere"
              >
                {readableFeedback(
                  outgoing,
                  feedbackBody(
                    outgoing,
                    (name) =>
                      ready && target.acceptsPictures !== false
                        ? feedbackFileUrl(repository, draft.id, name)
                        : name,
                    ready ? draft.id : undefined,
                  ),
                )}
              </pre>
            </details>
          )}
        </div>
      </DialogPanel>
      <DialogFooter className="sm:items-center">
        <div
          className={cn(
            "min-w-0 space-y-1 text-xs text-muted-foreground max-sm:order-last",
            // The other ways need the row for themselves.
            target === null || (ready && failure === null) ? "sm:flex-1" : "sm:mb-1 sm:basis-full",
          )}
        >
          {failure === null ? null : (
            <p role="alert" className="text-destructive-foreground">
              <T>
                Not sent: <Var>{messages(FAILURES[failure])}</Var> Your text is kept.
              </T>
            </p>
          )}
          <DestinationLine picturesRefused={picturesRefused} />
          {target === null || (ready && failure === null) ? null : (
            <PassItOn
              disabled={!mayAct}
              secondary={ready}
              discard={maySend ? null : discard}
              onSave={() => void saveFeedbackFile(outgoing)}
              // GitHub shows a repository it said nothing about as a missing page.
              issueUrl={
                target.status === "no-access" && target.visibility === null
                  ? null
                  : newFeedbackIssueUrl(repository, outgoing, draft.report)
              }
            />
          )}
        </div>
        {maySend ? (
          <div className="flex shrink-0 flex-col-reverse gap-2 sm:flex-row">
            {discard}
            <DialogAction disabled={!mayAct || !ready} onClick={submit}>
              {sending ? <Spinner size="sm" /> : null}
              {failure === null ? gt({ context: "verb, sends the feedback" })`Send` : gt`Try again`}
            </DialogAction>
          </div>
        ) : null}
      </DialogFooter>
    </div>
  );
}

/** One line: where it goes and who can read it, or why this computer cannot send it. */
function DestinationLine({ picturesRefused }: { readonly picturesRefused: boolean }) {
  const target = useFeedbackStore((state) => state.target);
  if (target === null) {
    return (
      <p>
        <T>Checking where it can go…</T>
      </p>
    );
  }
  const repository = <strong className="font-medium">{target.repository}</strong>;
  if (picturesRefused) {
    return (
      <p>
        <T>Concordia cannot send your pictures by itself. Without them, it can send your text.</T>
      </p>
    );
  }
  if (target.status === "ready") {
    return (
      <p>
        {target.visibility === "public" ? (
          <span className="flex items-start gap-1.5 text-foreground">
            <GlobeIcon aria-hidden className="mt-px size-3.5 shrink-0" />
            <span>
              <T>
                Public: becomes an issue in <Var>{repository}</Var> on GitHub, where everyone can
                read it.
              </T>
            </span>
          </span>
        ) : (
          <T>
            Goes to <Var>{repository}</Var> on GitHub. Only people invited there can read it.
          </T>
        )}
      </p>
    );
  }
  return (
    <p>
      {target.status === "no-server" ? (
        <T>No server is connected that could send it.</T>
      ) : target.status === "signed-out" ? (
        <T>Concordia is not signed in to GitHub, so it cannot send this by itself.</T>
      ) : target.status === "no-access" ? (
        <T>
          Concordia cannot send this by itself: your GitHub account has no access to{" "}
          <Var>{repository}</Var>.
        </T>
      ) : (
        <T>GitHub could not be reached, so Concordia cannot send this now.</T>
      )}
    </p>
  );
}

/** What is left when Concordia cannot send it, each way with what it does. */
function PassItOn({
  disabled,
  secondary,
  discard,
  issueUrl,
  onSave,
}: {
  readonly disabled: boolean;
  /** Trying again comes first. */
  readonly secondary: boolean;
  readonly discard: React.ReactNode;
  readonly issueUrl: string | null;
  readonly onSave: () => void;
}) {
  return (
    <ul className="flex flex-col gap-3 pt-2">
      <li className="flex items-center justify-between gap-4">
        <span className="min-w-0 text-pretty">
          <T>One file with your text and pictures, to send in any messenger.</T>
        </span>
        <span className="flex shrink-0 gap-2">
          {discard}
          <Button
            size="sm"
            variant={secondary ? "outline" : "default"}
            disabled={disabled}
            onClick={onSave}
          >
            <T>Save as a file</T>
          </Button>
        </span>
      </li>
      {issueUrl === null ? null : (
        <li className="flex items-center justify-between gap-4">
          <span className="min-w-0 text-pretty">
            <T>Your browser opens with the text filled in. Paste the pictures there yourself.</T>
          </span>
          <Button
            className="shrink-0"
            size="sm"
            variant="outline"
            disabled={disabled}
            render={
              disabled ? undefined : <a href={issueUrl} target="_blank" rel="noreferrer noopener" />
            }
          >
            <T>Open GitHub</T>
          </Button>
        </li>
      )}
    </ul>
  );
}

function ChatMessagesTick({
  draft,
  chat,
  disabled,
}: {
  readonly draft: FeedbackDraft;
  readonly chat: DraftMention;
  readonly disabled: boolean;
}) {
  const id = useId();
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const title = chat.mention.kind === "chat" ? chat.mention.title : "";
  const change = async (checked: boolean) => {
    if (!checked) {
      editFeedbackDraft(draft.id, ({ mentions }) => ({
        mentions: mentions.map(({ messages, ...mention }) =>
          mention.token === chat.token || messages === undefined
            ? mention
            : { ...mention, messages },
        ),
      }));
      return;
    }
    if (chat.thread === undefined) return;
    setState("loading");
    setState((await addChatMessages(draft.id, chat.token, chat.thread)) ? "idle" : "failed");
  };
  return (
    <div className="text-sm">
      <label htmlFor={id} className="flex items-center gap-2.5">
        <Checkbox
          id={id}
          checked={chat.messages !== undefined || state === "loading"}
          disabled={disabled || state === "loading"}
          onCheckedChange={(checked) => void change(checked)}
        />
        <span className="min-w-0 truncate">
          <T>
            “<Var>{title}</Var>” with its messages
          </T>
        </span>
        {state === "loading" ? <Spinner size="sm" /> : null}
      </label>
      {state === "failed" ? (
        <p role="alert" className="ps-7 text-xs text-destructive-foreground">
          <T>The messages could not be read. Only the title is added.</T>
        </p>
      ) : null}
    </div>
  );
}
