import type { BesideChatItem, BesideChatShow, ScopedThreadRef } from "@concordia/contracts";
import { readFilePreviewResponse } from "@concordia/client-runtime/file-preview";
import { isBesideChatFile } from "@concordia/shared/besideChat";
import { T, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { besideItemLabel } from "../beside/besideChat.logic";
import { useBesideChatActions } from "../beside/useBesideChatActions";
import { useSeenOnScreen } from "../beside/useSeenOnScreen";
import ChatMarkdown from "../ChatMarkdown";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { MESSAGE_HEADING_LEVEL } from "./TimelineRowParts";

/** What the agent showed for a question, one item after the other. */
export function QuestionShownItems({
  threadRef,
  show,
  litItemId,
  onExpandImage,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly show: BesideChatShow;
  readonly litItemId: string | null;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
}) {
  const m = useMessages();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const files = show.items.filter(isBesideChatFile);
  const urls = useAssetUrls(
    threadRef.environmentId,
    files.map((item) => ({
      _tag: "attachment" as const,
      attachmentId: item.attachmentId,
      fileName: item.name,
      mimeType: item.mimeType,
      disposition: "inline" as const,
    })),
  );
  const urlOf = (item: BesideChatItem) => urls[files.findIndex(({ id }) => id === item.id)] ?? null;
  // A web page is only a link here.
  useSeenOnScreen({ threadRef, show, root, grid: true, items: files });
  const pictures = files.flatMap((item) => {
    const src = item.kind === "image" ? urlOf(item) : null;
    return src === null
      ? []
      : [{ id: item.id, src, name: besideItemLabel(item, m), mimeType: item.mimeType }];
  });
  const groupSize = (item: BesideChatItem) =>
    "group" in item && item.group !== undefined
      ? show.items.filter((other) => "group" in other && other.group === item.group).length
      : 1;
  return (
    <div ref={setRoot} className="grid grid-cols-2 gap-x-3 gap-y-5">
      {show.items.map((item) => (
        <figure
          key={item.id}
          data-shown-item={item.id}
          data-beside-item={item.id}
          className={cn(
            "-mx-1.5 min-w-0 rounded-md px-1.5 transition-colors duration-500",
            // Pictures that belong together stand beside each other.
            groupSize(item) === 1 && "col-span-2",
            litItemId === item.id && "bg-primary/10",
          )}
        >
          <ShownItem
            threadRef={threadRef}
            item={item}
            url={urlOf(item)}
            showTitle={show.title}
            onExpand={() =>
              onExpandImage({
                index: Math.max(
                  0,
                  pictures.findIndex(({ id }) => id === item.id),
                ),
                images: pictures.map(({ id: _id, ...picture }) => picture),
              })
            }
          />
        </figure>
      ))}
    </div>
  );
}

function ShownItem({
  threadRef,
  item,
  url,
  showTitle,
  onExpand,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly item: BesideChatItem;
  readonly url: string | null;
  readonly showTitle: string;
  readonly onExpand: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { openAddress } = useBesideChatActions();
  const label = besideItemLabel(item, m);
  // The section's heading or the text itself can say the same already.
  const caption = item.caption === showTitle ? undefined : item.caption;
  if (item.kind === "web") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0">
          {caption === undefined ? null : <ShownCaption>{caption}</ShownCaption>}
          <bdi dir="ltr" className="text-xs text-muted-foreground">
            {item.url}
          </bdi>
        </span>
        <Button size="sm" variant="outline" onClick={() => void openAddress(threadRef, item.url)}>
          <ExternalLinkIcon aria-hidden />
          {gt`Open in browser`}
        </Button>
      </div>
    );
  }
  if (item.kind === "note" || item.kind === "diagram") {
    return (
      <ShownText
        threadRef={threadRef}
        url={url}
        diagram={item.kind === "diagram"}
        caption={caption}
      />
    );
  }
  return (
    <>
      {caption === undefined ? null : <ShownCaption>{caption}</ShownCaption>}
      {item.kind === "page" ? (
        <div className="flex h-[min(28rem,60dvh)] flex-col overflow-hidden rounded-md border border-border">
          <AttachmentFilePreview
            name={item.name}
            mimeType={item.mimeType}
            sizeBytes={0}
            asset={{ environmentId: threadRef.environmentId, attachmentId: item.attachmentId }}
            htmlRender
            loadInlineMedia={false}
            threadRef={threadRef}
            actionsTarget={null}
          />
        </div>
      ) : url === null ? null : item.kind === "video" ? (
        <video
          controls
          playsInline
          preload="metadata"
          src={url}
          aria-label={label}
          className="max-h-96 w-full rounded-md border border-border"
        />
      ) : (
        <button
          type="button"
          aria-label={gt`Enlarge ${label}`}
          onClick={onExpand}
          className="block w-full cursor-zoom-in overflow-hidden rounded-md border border-border outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <AttachmentImage
            name={item.name}
            mimeType={item.mimeType}
            src={url}
            alt={label}
            className="max-h-[32rem] w-full object-contain"
          />
        </button>
      )}
    </>
  );
}

function ShownCaption({ children }: { readonly children: string }) {
  return (
    <figcaption className="mb-1 text-xs text-muted-foreground" dir={textDirection(children)}>
      {children}
    </figcaption>
  );
}

const FIRST_HEADING = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/m;

/** A note or diagram as part of the page, without the frame and tools of a file. */
function ShownText({
  threadRef,
  url,
  diagram,
  caption,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly url: string | null;
  readonly diagram: boolean;
  readonly caption: string | undefined;
}) {
  const [loaded, setLoaded] = useState<{ readonly url: string; readonly text: string | null }>();
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- reads a file from its address and stops when the page goes
  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal })
      .then((response) => readFilePreviewResponse(response, controller.signal))
      .then(
        ({ text }) => setLoaded({ url, text }),
        () => {
          if (!controller.signal.aborted) setLoaded({ url, text: null });
        },
      );
    return () => controller.abort();
  }, [url]);
  const text = loaded?.text;
  if (text === null) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>Could not load this file.</T>
      </p>
    );
  }
  return (
    <>
      {caption === undefined ||
      (text !== undefined && FIRST_HEADING.exec(text)?.[1] === caption) ? null : (
        <ShownCaption>{caption}</ShownCaption>
      )}
      {text === undefined ? null : (
        <ChatMarkdown
          text={diagram ? ["```mermaid", text, "```"].join("\n") : text}
          parseRawHtml={false}
          loadInlineMedia={false}
          externalLinksOnly
          cwd={undefined}
          threadRef={threadRef}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
        />
      )}
    </>
  );
}
