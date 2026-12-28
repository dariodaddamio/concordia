import type { AssetResource, EnvironmentId } from "@concordia/contracts";
import { useState } from "react";

import { useAssetUrls } from "~/assets/assetUrls";

import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";

export interface SetPicture {
  readonly key: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly resource: AssetResource;
  /** Its address where the host has it on screen already. */
  readonly src?: string | null | undefined;
}

/** Opens a picture large together with the others its host holds, in the host's order. */
export function PictureSetDialog({
  environmentId,
  pictures,
  openedAt,
  onShow,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly pictures: ReadonlyArray<SetPicture>;
  readonly openedAt: string;
  readonly onShow?: ((key: string) => void) | undefined;
  /** Gets the picture that was open last. */
  readonly onClose: (key: string) => void;
}) {
  const [shown, setShown] = useState(openedAt);
  const urls = useAssetUrls(
    environmentId,
    pictures.map(({ resource }) => resource),
  );
  const index = pictures.findIndex(({ key }) => key === openedAt);
  if (index < 0) return null;
  return (
    <ExpandedImageDialog
      preview={{
        index,
        images: pictures.map((picture, position) => {
          const src = picture.src ?? urls[position] ?? null;
          return {
            src,
            name: picture.name,
            ...(picture.mimeType === undefined ? {} : { mimeType: picture.mimeType }),
            actionsSource: {
              kind: "image" as const,
              name: picture.name,
              src,
              asset: { environmentId, resource: picture.resource },
            },
          };
        }),
      }}
      onIndexChange={(next) => {
        const key = pictures[next]?.key;
        if (key === undefined) return;
        setShown(key);
        onShow?.(key);
      }}
      onClose={() => onClose(shown)}
    />
  );
}
