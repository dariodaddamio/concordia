import { useGT } from "gt-react";
import { ImageIcon, PencilIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { ComposerImageThumbnail } from "../chat/ComposerImageThumbnail";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { FeedbackDraft } from "./feedback.logic";
import { savePictureEdit } from "./feedbackActions";
import { editFeedbackDraft } from "./feedbackDraftStore";

export function FeedbackPictures({
  draft,
  disabled,
}: {
  readonly draft: FeedbackDraft;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const urls = useRef<string[]>([]);
  if (draft.pictures.length === 0) return null;

  const nameOf = (index: number) => gt`Picture ${{ number: index + 1 }}`;
  const open = (opened: number) =>
    setPreview({
      index: opened,
      images: draft.pictures.map(({ id, file }, index) => {
        const src = URL.createObjectURL(file);
        urls.current.push(src);
        return {
          src,
          name: nameOf(index),
          mimeType: file.type,
          edit: {
            file,
            name: file.name,
            mimeType: file.type,
            startWithCover: true,
            save: async (edited) => {
              const saved = await savePictureEdit(draft.id, id, edited);
              if (saved !== null) urls.current.push(saved.src);
              return saved;
            },
          },
        };
      }),
    });
  const close = () => {
    setPreview(null);
    for (const url of urls.current.splice(0)) URL.revokeObjectURL(url);
  };

  return (
    <>
      <ul className="flex flex-wrap gap-3" aria-label={gt`Pictures`}>
        {draft.pictures.map((picture, index) => {
          const name = nameOf(index);
          const cover = gt`Cover parts of picture ${{ number: index + 1 }}`;
          return (
            <li key={picture.id} className="relative">
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={cover}
                    disabled={disabled}
                    className="group/picture relative block h-20 w-28 cursor-pointer overflow-hidden rounded-lg border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
                    onClick={() => open(index)}
                  />
                }
                label={cover}
              >
                <ComposerImageThumbnail
                  file={picture.file}
                  alt={name}
                  className="size-full object-cover object-top"
                  fallback={<ImageIcon className="m-auto size-5 text-muted-foreground" />}
                />
                <span className="absolute end-1 bottom-1 flex size-6 items-center justify-center rounded-md bg-black/70 text-white">
                  <PencilIcon aria-hidden className="size-3.5" />
                </span>
              </SharedTooltipTrigger>
              <span className="absolute -end-2 -top-2 flex rounded-full bg-popover">
                <Button
                  size="icon-xs-pill"
                  variant="outline"
                  aria-label={gt`Remove picture ${{ number: index + 1 }}`}
                  disabled={disabled}
                  onClick={() =>
                    editFeedbackDraft(draft.id, ({ pictures }) => ({
                      pictures: pictures.filter(({ id }) => id !== picture.id),
                    }))
                  }
                >
                  <XIcon />
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {preview === null ? null : <ExpandedImageDialog preview={preview} onClose={close} />}
    </>
  );
}
