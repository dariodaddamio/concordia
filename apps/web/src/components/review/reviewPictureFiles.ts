import { type EnvironmentId, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@concordia/contracts";
import { msg, type useMessages } from "gt-react";

import {
  type ComposerImageAttachment,
  type DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { releaseDraftAttachment, startAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { prepareImageForAttachment } from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";
import { holdQuestionAttachmentPreparation } from "../../questionAttachments";
import {
  classifyComposerAttachmentFile,
  normalizeComposerImageFileMimeType,
} from "../chat/composerAttachmentFiles";
import { serializeComposerImages } from "../chat/composerImagePersistence";
import { toastManager } from "../ui/toast";

/** Stores pasted or picked pictures as the item's attachments, with a copy that survives a reload. */
export async function addReviewPictures(input: {
  readonly target: DraftId;
  readonly environmentId: EnvironmentId;
  readonly files: ReadonlyArray<File>;
  readonly m: ReturnType<typeof useMessages>;
}): Promise<void> {
  const { target, environmentId, files, m } = input;
  const slot = holdQuestionAttachmentPreparation(target);
  const failed: string[] = [];
  const images: ComposerImageAttachment[] = [];
  for (const file of files) {
    const result =
      classifyComposerAttachmentFile(file) === "image"
        ? await prepareImageForAttachment(
            normalizeComposerImageFileMimeType(file),
            PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
            { resize: readResizeImageAttachments() },
          ).catch(() => null)
        : null;
    if (!result?.ok) {
      failed.push(file.name);
      continue;
    }
    images.push({
      type: "image",
      id: randomUUID(),
      name: result.file.name.trim() ? result.file.name : "image",
      mimeType: result.file.type,
      sizeBytes: result.file.size,
      previewUrl: URL.createObjectURL(result.file),
      file: result.file,
    });
  }
  const store = useComposerDraftStore.getState();
  // The review may have closed while the pictures were read.
  const stored = new Set(slot.owns() ? store.addImages(target, images) : []);
  for (const image of images) {
    if (stored.has(image.id)) startAttachmentUpload({ environmentId, image, draftTarget: target });
    else URL.revokeObjectURL(image.previewUrl);
  }
  slot.release();
  if (failed.length > 0) {
    toastManager.add({
      type: "error",
      title: m(msg`Only pictures can be added here. Not added: ${{ names: failed.join(", ") }}`),
    });
  }
  const kept = images.filter((image) => stored.has(image.id));
  if (kept.length > 0) {
    await store.appendPersistedAttachments(target, kept, await serializeComposerImages(kept, []));
  }
}

export function removeReviewPicture(target: DraftId, image: ComposerImageAttachment): void {
  releaseDraftAttachment(image);
  useComposerDraftStore.getState().removeImage(target, image.id);
}
