import { runAtomCommand, squashAtomCommandFailure } from "@concordia/client-runtime/state/runtime";
import {
  AuthDiagnosticsReadScope,
  AuthSourceControlWriteScope,
  FeedbackSendError,
  type ScopedThreadRef,
} from "@concordia/contracts";
import { feedbackBody, feedbackTitle } from "@concordia/shared/feedback";
import { getMessages, msg } from "gt-react";
import * as Schema from "effect/Schema";

import { APP_VERSION } from "../../branding";
import { isElectron } from "../../env";
import { readAppErrors } from "../../lib/appErrors";
import { createCanvas, readImageColorSpace } from "../../lib/imageCanvas";
import {
  compressImageToByteLimit,
  encodeCanvas,
  isHeicImageFile,
  prepareImageForAttachment,
} from "../../lib/imageCompression";
import { storedZip } from "../../lib/storedZip";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  feedbackEnvironment,
  feedbackServersOf,
  readFeedbackServersKey,
} from "../../state/feedback";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentSession, sessionHasScope } from "../../state/session";
import { downloadBlob } from "../media/mediaContent";
import { toastManager } from "../ui/toast";
import {
  chatMessagesText,
  composeFeedbackReport,
  encodeFeedbackFiles,
  FEEDBACK_REPOSITORY,
  MAX_PICTURES,
  outgoingFeedback,
  REPORTED_MS,
  type FeedbackDraft,
  type OutgoingFeedback,
} from "./feedback.logic";
import {
  clearFeedbackDraft,
  editFeedbackDraft,
  loadFeedbackDraft,
  useFeedbackStore,
} from "./feedbackDraftStore";
import { setFeedbackOpener } from "./feedbackOpener";

const isFeedbackSendError = Schema.is(FeedbackSendError);
const quiet = { reportFailure: false, reportDefect: false } as const;
const { getState, setState } = useFeedbackStore;

const CLOSING_POPUP = '[data-slot="command-dialog-popup"], [data-slot="menu-popup"]';
const CLOSING_POPUP_FRAMES = 40;

/** The way in was a palette or a menu: the picture and the cursor wait until it is gone. */
async function popupsClosed(): Promise<void> {
  for (let frame = 0; frame < CLOSING_POPUP_FRAMES; frame++) {
    if (document.querySelector(CLOSING_POPUP) === null) return;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

async function pictureOfWindow(): Promise<File | null> {
  const image = await window.desktopBridge?.captureWindow?.().catch(() => null);
  return image ? new File([image], "concordia.png", { type: "image/png" }) : null;
}

/** Without the query, where links carry their tokens. The desktop app keeps its page in the hash. */
const currentPage = () =>
  (isElectron ? window.location.hash.replace(/^#/u, "") : window.location.pathname).split("?")[0] ||
  "/";

async function openFeedback(options: { readonly error?: string } = {}): Promise<void> {
  if (getState().request !== null) return;
  await popupsClosed();
  const [windowPicture] = await Promise.all([pictureOfWindow(), loadFeedbackDraft()]);
  setState({
    request: { windowPicture, page: currentPage(), error: options.error ?? null },
    sentUrl: null,
    ...(getState().sending ? {} : { failure: null }),
  });
  if (options.error !== undefined && !getState().sending) await addReport();
}

export const closeFeedback = () => setState({ request: null });

/** Asks the connected servers in turn, this computer's own first, until one can send. */
export async function findFeedbackTarget(servers = readFeedbackServersKey()): Promise<void> {
  let found: ReturnType<typeof getState>["target"] = null;
  for (const environmentId of feedbackServersOf(servers)) {
    const answer = await runAtomCommand(
      appAtomRegistry,
      feedbackEnvironment.target,
      { environmentId, input: {} },
      { ...quiet, signal: AbortSignal.timeout(40_000) },
    );
    // A later question is on its way with the servers as they are now.
    if (servers !== readFeedbackServersKey()) return;
    if (answer._tag !== "Success") continue;
    const maySend = sessionHasScope(
      appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
      AuthSourceControlWriteScope,
    );
    const target = {
      ...answer.value,
      ...(maySend ? {} : { status: "no-access" as const }),
      environmentId,
    };
    found ??= target;
    if (target.status !== "ready") continue;
    found = target;
    break;
  }
  setState({ target: found ?? { status: "no-server", repository: FEEDBACK_REPOSITORY } });
}

export async function addReport(): Promise<void> {
  const { draft, request } = getState();
  if (draft === null || request === null) return;
  setState({ collecting: true });
  const servers = await Promise.all(
    feedbackServersOf(readFeedbackServersKey())
      .filter((environmentId) =>
        sessionHasScope(
          appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
          AuthDiagnosticsReadScope,
        ),
      )
      .map(async (environmentId) => {
        const answer = await runAtomCommand(
          appAtomRegistry,
          feedbackEnvironment.report,
          { environmentId, input: {} },
          { ...quiet, signal: AbortSignal.timeout(10_000) },
        );
        return answer._tag === "Success" ? answer.value.text : null;
      }),
  );
  // Taken out again while the servers were asked.
  if (!getState().collecting) return;
  const now = Date.now();
  const report = composeFeedbackReport({
    now,
    version: APP_VERSION,
    desktop: isElectron,
    system: navigator.userAgent,
    page: request.page,
    error: request.error,
    errors: readAppErrors(now - REPORTED_MS),
    servers,
  });
  setState({ collecting: false });
  editFeedbackDraft(draft.id, () => ({ report }));
}

export function removeReport(id: string): void {
  setState({ collecting: false });
  editFeedbackDraft(id, () => ({ report: null }));
}

const PICTURE_MAX_BYTES = 3 * 1024 * 1024;

/** Draws the picture again: a photo's file also says where it was taken. */
async function withoutMetadata(file: File): Promise<File | null> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(
    () => null,
  );
  if (bitmap === null) return null;
  const colorSpace = await readImageColorSpace(file);
  const surface = createCanvas(bitmap.width, bitmap.height, colorSpace);
  surface?.context.drawImage(bitmap, 0, 0);
  bitmap.close();
  if (surface === null) return null;
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  const blob = await encodeCanvas(surface.canvas, colorSpace, 0.92, type);
  return blob === null ? null : new File([blob], file.name, { type });
}

async function preparePicture(file: File): Promise<File | null> {
  const source = isHeicImageFile(file)
    ? await prepareImageForAttachment(file, PICTURE_MAX_BYTES)
    : { ok: true as const, file };
  if (!source.ok) return null;
  const clean = await withoutMetadata(source.file);
  if (clean === null) return null;
  const small = await compressImageToByteLimit(clean, PICTURE_MAX_BYTES);
  return small.ok ? small.file : null;
}

export async function addPictures(id: string, files: ReadonlyArray<File>): Promise<void> {
  const pictures = files.filter((file) => file.type.startsWith("image/") || isHeicImageFile(file));
  const prepared = await Promise.all(pictures.map(preparePicture));
  const readable = prepared.flatMap((file) => (file === null ? [] : [{ id: randomUUID(), file }]));
  const room = MAX_PICTURES - (getState().draft?.pictures.length ?? 0);
  editFeedbackDraft(id, (draft) => ({
    pictures: [...draft.pictures, ...readable].slice(0, MAX_PICTURES),
  }));
  if (readable.length === files.length && readable.length <= room) return;
  const m = await getMessages();
  toastManager.add({
    type: "warning",
    title:
      readable.length > room
        ? m(msg`Feedback takes up to ${{ count: MAX_PICTURES }} pictures`)
        : m(msg("Only pictures can be added here")),
  });
}

export async function savePictureEdit(id: string, pictureId: string, file: File) {
  const prepared = await preparePicture(file);
  if (prepared === null) return null;
  editFeedbackDraft(id, (draft) => ({
    pictures: draft.pictures.map((picture) =>
      picture.id === pictureId ? { ...picture, file: prepared } : picture,
    ),
  }));
  return { src: URL.createObjectURL(prepared), file: prepared };
}

/** Adds a mentioned chat's messages to the draft; false when they could not be read. */
export async function addChatMessages(
  id: string,
  token: string,
  thread: ScopedThreadRef,
): Promise<boolean> {
  const transcript = await runAtomCommand(
    appAtomRegistry,
    orchestrationEnvironment.threadTranscript,
    { environmentId: thread.environmentId, input: { threadId: thread.threadId } },
    quiet,
  );
  if (transcript._tag !== "Success") return false;
  const messages = chatMessagesText(transcript.value);
  editFeedbackDraft(id, (draft) => ({
    mentions: draft.mentions.map((mention) =>
      mention.token === token ? { ...mention, messages } : mention,
    ),
  }));
  return true;
}

export async function sendFeedback(draft: FeedbackDraft): Promise<void> {
  const { target, sending } = getState();
  if (sending || target?.status !== "ready" || target.visibility === null) return;
  setState({ sending: true, failure: null });
  const outgoing = outgoingFeedback(draft);
  const result = await runAtomCommand(
    appAtomRegistry,
    feedbackEnvironment.send,
    {
      environmentId: target.environmentId,
      input: {
        id: draft.id,
        text: outgoing.text,
        mentions: outgoing.mentions,
        files: await encodeFeedbackFiles(outgoing.files),
        visibility: target.visibility,
      },
    },
    quiet,
  );
  const m = await getMessages();
  if (result._tag === "Success") {
    clearFeedbackDraft();
    setState({ sending: false, sentUrl: result.value.url });
    if (getState().request === null) {
      toastManager.add({ type: "success", title: m(msg("Thank you. Your feedback has arrived.")) });
    }
    return;
  }
  const error = squashAtomCommandFailure(result);
  setState({ sending: false, failure: isFeedbackSendError(error) ? error.reason : "unknown" });
  if (isFeedbackSendError(error) && error.reason !== "rate-limited") void findFeedbackTarget();
  if (getState().request === null) {
    toastManager.add({
      type: "error",
      title: m(msg("Your feedback was not sent")),
      description: m(msg("It is kept. Open Send feedback to try again.")),
      data: { hideCopyButton: true },
    });
  }
}

/** One archive with the text, the pictures and the log, for any messenger. Needs no server. */
export async function saveFeedbackFile(outgoing: OutgoingFeedback): Promise<void> {
  const encoder = new TextEncoder();
  const now = new Date();
  const files = await Promise.all(
    outgoing.files.map(async (file) => ({
      name: file.name,
      data:
        "text" in file
          ? encoder.encode(file.text)
          : new Uint8Array(await file.picture.arrayBuffer()),
    })),
  );
  const text = `# ${feedbackTitle(outgoing.text)}\n\n${feedbackBody(outgoing, (name) => name)}\n`;
  downloadBlob(
    storedZip([{ name: "feedback.md", data: encoder.encode(text) }, ...files], now),
    `concordia-feedback-${now.toISOString().slice(0, 10)}.zip`,
  );
}

setFeedbackOpener(openFeedback);
