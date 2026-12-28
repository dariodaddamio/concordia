import type { ReviewPicture, ReviewPiece, ScopedThreadRef } from "@concordia/contracts";
import { filePreviewKind, hostPreviewMimeTypeFromExtension } from "@concordia/shared/filePreview";
import { isLoopbackHost } from "@concordia/shared/preview";
import { useAtomValue } from "@effect/atom-react";
import { FileDiff } from "@pierre/diffs/react";
import { useGT, useMessages } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { useRenderedAppearance } from "../../hooks/useTheme";
import {
  DIFF_SURFACE_THEME_UNSAFE_CSS,
  getRenderablePatch,
  resolveFileDiffPath,
  useDiffThemeName,
} from "../../lib/diffRendering";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import { ensureLocalApi } from "../../localApi";
import { clientHostEnvironmentAtom } from "../../state/clientHostEnvironment";
import { usePreparedConnection } from "../../state/session";
import ChatMarkdown from "../ChatMarkdown";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { PictureSetDialog } from "../media/PictureSetDialog";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  type CompareMode,
  pictureName,
  pictureResource,
  ReviewCompareStage,
  ReviewPictureStage,
  type ReviewPins,
} from "./ReviewPictures";
import { CopyTooltip } from "../CopyTooltip";
import { PathTooltip } from "../PathTooltip";

export function ReviewPieceView({
  threadRef,
  piece,
  index,
  title,
  pins,
  narrow,
  compareMode,
  onCompareMode,
  pieces,
  onPiece,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly piece: ReviewPiece;
  readonly index: number;
  readonly title: string;
  readonly pins: ReviewPins;
  readonly narrow: boolean;
  readonly compareMode: CompareMode;
  readonly onCompareMode: (mode: CompareMode) => void;
  readonly pieces: ReadonlyArray<ReviewPiece>;
  readonly onPiece: (index: number) => void;
}) {
  switch (piece._tag) {
    case "picture":
      return (
        <ReviewPictureStage
          threadRef={threadRef}
          piece={piece}
          index={index}
          title={title}
          pins={pins}
        />
      );
    case "compare":
      return (
        <ReviewCompareStage
          threadRef={threadRef}
          piece={piece}
          index={index}
          pins={pins}
          mode={compareMode}
          onMode={onCompareMode}
          narrow={narrow}
        />
      );
    case "web":
      return <WebPage threadRef={threadRef} url={piece.url} title={title} />;
    case "text":
      return (
        <div
          data-review-stage
          tabIndex={0}
          role="region"
          aria-label={title}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <ChatMarkdown
            text={piece.text}
            parseRawHtml={false}
            loadInlineMedia={false}
            externalLinksOnly
            cwd={undefined}
            threadRef={threadRef}
            className="mx-auto max-w-2xl px-5 py-6 text-base text-foreground sm:px-8 sm:py-8"
          />
        </div>
      );
    case "file":
      return (
        <ReviewFile
          threadRef={threadRef}
          path={piece.path}
          index={index}
          pieces={pieces}
          onPiece={onPiece}
        />
      );
    case "diff":
      return <ReviewDiff diff={piece.diff} title={title} />;
  }
}

// React sets this attribute but its types lack it.
const WITHOUT_COOKIES: object = { credentialless: true };

/**
 * The page runs in an opaque origin without popups, so it can reach neither the app's session nor
 * its storage. Cookies ignore ports, so any page on the app's host would get the session cookie:
 * the frame loads without cookies, and a browser that can't do that does not frame such a page.
 */
export function WebPage({
  threadRef,
  url,
  title,
  onOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly title: string;
  readonly onOpen?: (url: string) => void;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const connection = usePreparedConnection(threadRef.environmentId);
  const sameMachine = useAtomValue(clientHostEnvironmentAtom(threadRef.environmentId));
  const parsed = URL.parse(url);
  const appAddresses = [
    URL.parse(view.location.origin),
    connection._tag === "Some" ? URL.parse(connection.value.httpBaseUrl) : null,
  ];
  const own = parsed !== null && appAddresses.some((app) => app?.origin === parsed.origin);
  const getsCookie =
    parsed !== null &&
    !("credentialless" in HTMLIFrameElement.prototype) &&
    appAddresses.some((app) => app?.hostname === parsed.hostname);
  const elsewhere = parsed !== null && isLoopbackHost(parsed.hostname) && !sameMachine;
  const notice =
    parsed === null
      ? gt`This address cannot be opened.`
      : own
        ? gt`This address belongs to Concordia itself, so it is not shown here.`
        : elsewhere
          ? gt`This page runs on the machine of the chat and cannot be shown on this one.`
          : getsCookie
            ? gt`This browser cannot show this page safely here. Open it in the browser.`
            : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
        <SharedTooltipTrigger
          label={<CopyTooltip value={url} />}
          render={<span className="min-w-0 flex-1 truncate" dir="ltr" />}
        >
          {url}
        </SharedTooltipTrigger>
        {parsed !== null ? (
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() =>
              onOpen ? onOpen(parsed.href) : void ensureLocalApi().shell.openExternal(parsed.href)
            }
          >
            <ExternalLinkIcon aria-hidden />
            {gt`Open in browser`}
          </Button>
        ) : null}
      </div>
      {notice === null ? (
        <>
          <p className="shrink-0 border-b border-border bg-muted px-3 py-2 text-sm text-foreground">
            {gt`Page stays empty? Some sites do not allow this. Open it in the browser.`}
          </p>
          <iframe
            key={url}
            src={url}
            title={title}
            sandbox="allow-scripts allow-forms"
            {...WITHOUT_COOKIES}
            referrerPolicy="no-referrer"
            allow=""
            className="min-h-0 w-full flex-1 border-0 bg-white"
          />
        </>
      ) : (
        <p className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground">{notice}</p>
      )}
    </div>
  );
}

/** Every picture of an item, in the order of its pieces. */
function reviewPictureSet(threadRef: ScopedThreadRef, pieces: ReadonlyArray<ReviewPiece>) {
  const { threadId } = threadRef;
  return pieces.flatMap((piece, index) => {
    const pictures: ReadonlyArray<ReviewPicture> =
      piece._tag === "picture"
        ? [piece.picture]
        : piece._tag === "compare"
          ? [piece.before, piece.after]
          : piece._tag === "file" && filePreviewKind({ name: piece.path }) === "image"
            ? [{ path: piece.path }]
            : [];
    return pictures.map((picture, side) => ({
      key: `${index}:${side}`,
      index,
      name: pictureName(picture) || (piece.caption ?? ""),
      mimeType: "mimeType" in picture ? picture.mimeType : undefined,
      resource: pictureResource(threadId, picture),
    }));
  });
}

function ReviewFile({
  threadRef,
  path,
  index,
  pieces,
  onPiece,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly path: string;
  readonly index: number;
  readonly pieces: ReadonlyArray<ReviewPiece>;
  readonly onPiece: (index: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const pictures = reviewPictureSet(threadRef, pieces);
  const current = pictures.find((picture) => picture.index === index);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const name = path.split(/[\\/]/).at(-1) ?? path;
  const mimeType = hostPreviewMimeTypeFromExtension(name.slice(name.lastIndexOf(".")));
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex min-h-10 shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-xs text-muted-foreground">
        <SharedTooltipTrigger
          label={<PathTooltip path={path} environmentId={threadRef.environmentId} />}
          variant="path"
          render={<span className="flex min-w-0 flex-1 gap-2" dir="ltr" />}
        >
          <span className="max-w-full shrink-0 truncate text-foreground">{name}</span>
          <span className="min-w-0 truncate">{path.slice(0, -name.length)}</span>
        </SharedTooltipTrigger>
        <div ref={setActions} className="flex shrink-0 items-center gap-1" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <AttachmentFilePreview
          key={path}
          name={name}
          mimeType={mimeType ?? "text/plain"}
          sizeBytes={0}
          asset={{
            environmentId: threadRef.environmentId,
            resource: {
              _tag: "media-file",
              threadId: threadRef.threadId,
              path,
              // Source files have no safe inline type, so their text is read as a download.
              ...(mimeType === null ? { disposition: "attachment" as const } : {}),
            },
          }}
          threadRef={threadRef}
          actionsTarget={actions}
          loadInlineMedia={false}
          onExpandPicture={
            current !== undefined && pictures.length > 1 ? () => setExpanded(true) : undefined
          }
        />
      </div>
      {expanded && current !== undefined ? (
        <PictureSetDialog
          environmentId={threadRef.environmentId}
          pictures={pictures}
          openedAt={current.key}
          onClose={(key) => {
            setExpanded(false);
            const last = pictures.find((picture) => picture.key === key);
            if (last !== undefined) onPiece(last.index);
          }}
        />
      ) : null}
    </div>
  );
}

function ReviewDiff({ diff, title }: { readonly diff: string; readonly title: string }) {
  const m = useMessages();
  const appearance = useRenderedAppearance();
  const theme = useDiffThemeName(appearance);
  const patch = getRenderablePatch(diff, "review-diff", undefined, m);
  return (
    <div
      data-review-stage
      tabIndex={0}
      role="region"
      aria-label={title}
      className="min-h-0 flex-1 overflow-auto overscroll-contain bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {patch?.kind === "files" ? (
        <DiffWorkerPoolProvider>
          {patch.files.map((file) => (
            <FileDiff
              key={resolveFileDiffPath(file)}
              fileDiff={file}
              options={{
                collapsed: false,
                diffStyle: "unified",
                overflow: "wrap",
                theme,
                themeType: appearance,
                preferredHighlighter: PREFERRED_HIGHLIGHTER,
                unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
              }}
            />
          ))}
        </DiffWorkerPoolProvider>
      ) : (
        <pre className="p-4 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{diff}</pre>
      )}
    </div>
  );
}
