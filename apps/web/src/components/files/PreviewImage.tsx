import { lazy, Suspense } from "react";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

const PreviewImageContent = lazy(() => import("./PreviewImageContent"));

export function PreviewImage(props: {
  readonly src: string;
  readonly name: string;
  readonly mimeType?: string;
  readonly onError?: (message: string) => void;
  readonly isLocalFile?: boolean;
  /** A host's header that holds the zoom controls, in place of the picture's own row. */
  readonly controlsTarget?: HTMLElement | null;
  /** A host that opens the picture large itself, together with the others it shows. */
  readonly onExpand?: (() => void) | undefined;
}) {
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <PreviewImageContent {...props} />
    </Suspense>
  );
}
