import {
  ChatAttachmentId,
  DecisionEvidencePictureMimeType,
  decisionEvidenceQuoteSource,
  isDecisionReplyMessage,
  type OrchestrationV2UserInputQuestion,
  type OrchestrationV2QuestionEvidence,
  type ScopedThreadRef,
} from "@concordia/contracts";
import * as Schema from "effect/Schema";
import { Fragment, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { useAssetUrls } from "~/assets/assetUrls";
import { openAssistantCitation, useSideChatParentId } from "~/lib/assistantCitationNavigation";
import { ensureLocalApi } from "~/localApi";
import type { PendingUserInput } from "../../session-logic";
import type { ThreadStructure } from "@concordia/client-runtime/state/shell";
import { DecisionCommand } from "./DecisionCommand";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

export interface DecisionEvidenceContext {
  readonly messages: ThreadStructure["messages"];
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  /** The question that waits. A command can only be run for one that does. */
  readonly open?:
    | {
        readonly requestId: PendingUserInput["requestId"];
        readonly question: OrchestrationV2UserInputQuestion;
        /** Appends to the typed answer. Returns false when the answer takes no text now. */
        readonly onAddToAnswer: (text: string) => boolean;
      }
    | undefined;
}

type EvidenceBlock = NonNullable<OrchestrationV2QuestionEvidence["blocks"]>[number];

/** One block of what an agent gave with a question. Its title stands above it on the page. */
export function DecisionEvidence({
  block,
  blockIndex,
  context,
  threadRef,
}: {
  readonly block: EvidenceBlock;
  readonly blockIndex: number;
  readonly context: DecisionEvidenceContext;
  readonly threadRef: ScopedThreadRef;
}) {
  switch (block._tag) {
    case "table":
      return <EvidenceTable block={block} />;
    case "quote":
      return <EvidenceQuote block={block} context={context} threadRef={threadRef} />;
    case "pictures":
      return <EvidencePictures block={block} context={context} threadRef={threadRef} />;
    case "link":
      return <EvidenceLink block={block} />;
    case "command": {
      const { open } = context;
      const commandRef = open
        ? {
            threadId: threadRef.threadId,
            requestId: open.requestId,
            questionId: open.question.id,
            blockIndex,
          }
        : null;
      return (
        <DecisionCommand
          // Another question's command must not show this one's output.
          key={JSON.stringify([commandRef, block.command])}
          environmentId={threadRef.environmentId}
          commandRef={commandRef}
          command={block.command}
          recordedOutput={block.output}
          onAddToAnswer={
            open && open.question.allowCustomAnswer !== false ? open.onAddToAnswer : undefined
          }
        />
      );
    }
  }
}

function EvidenceUnavailable({ children }: { readonly children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function EvidenceTable({ block }: { readonly block: Extract<EvidenceBlock, { _tag: "table" }> }) {
  const columnClass = (index: number) =>
    cn(
      "min-w-0 px-2 text-start",
      block.columnStyles?.[index] === "number" && "tabular-nums @sm/decision:text-end",
    );
  return (
    <div>
      <table
        aria-label={block.title}
        role="table"
        className="block w-full text-sm @sm/decision:table @sm/decision:border-separate @sm/decision:border-spacing-0"
      >
        <thead
          role="rowgroup"
          className="sr-only @sm/decision:not-sr-only @sm/decision:sticky @sm/decision:top-0 @sm/decision:z-10 @sm/decision:table-header-group bg-(--chat-composer-attached-surface,var(--card)) @sm/decision:after:pointer-events-none @sm/decision:after:absolute @sm/decision:after:inset-x-0 @sm/decision:after:top-full @sm/decision:after:h-2 @sm/decision:after:bg-linear-to-b @sm/decision:after:from-(--chat-composer-attached-surface,var(--card)) @sm/decision:after:to-transparent"
        >
          <tr role="row">
            {block.columns.map((column, index) => (
              <th
                // oxlint-disable-next-line react/no-array-index-key -- Column labels can repeat in this fixed table.
                key={column + index}
                role="columnheader"
                scope="col"
                className={cn(
                  columnClass(index),
                  "border-b border-border py-1.5 wrap-normal",
                  block.columnStyles?.[index] === "number" && "min-w-12 wrap-normal",
                )}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block @sm/decision:table-row-group">
          {block.rows.map((row, rowIndex) => (
            // oxlint-disable-next-line react/no-array-index-key -- Evidence rows are fixed and can share values.
            <Fragment key={rowIndex + ":" + row[0]}>
              {block.rowGroups
                ?.filter((group) => group.beforeRow === rowIndex)
                .map((group, groupIndex) => (
                  <tr
                    // oxlint-disable-next-line react/no-array-index-key -- Group headings are positional and can share a label.
                    key={group.label + groupIndex}
                    role="row"
                    data-decision-table-group
                    className="block data-[orphan=true]:invisible @sm/decision:table-row"
                  >
                    <th
                      role="rowheader"
                      scope="row"
                      colSpan={block.columns.length}
                      className={cn(
                        "block bg-muted/40 px-2 py-1.5 text-start font-medium text-muted-foreground @sm/decision:table-cell",
                      )}
                    >
                      {group.label}
                    </th>
                  </tr>
                ))}
              <tr
                role="row"
                data-decision-table-row
                className={cn(
                  "block border-b border-border/60 py-2 last:border-b-0 @sm/decision:table-row @sm/decision:py-0 last:*:border-b-0",
                )}
              >
                {block.columns.map((column, index) => {
                  const value = row[index];
                  return (
                    <td
                      // oxlint-disable-next-line react/no-array-index-key -- Cells follow the fixed order of the columns.
                      key={column + index}
                      role="cell"
                      className={cn(
                        columnClass(index),
                        "grid grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)] gap-2 py-0.5 align-top wrap-anywhere @sm/decision:table-cell @sm/decision:py-1.5 @sm/decision:border-b @sm/decision:border-border/60",
                      )}
                    >
                      <span aria-hidden className="text-muted-foreground @sm/decision:hidden">
                        {column}
                      </span>
                      {block.columnStyles?.[index] === "code" ? (
                        <code>{value}</code>
                      ) : (
                        <span
                          className={cn(block.columnStyles?.[index] === "number" && "text-end")}
                        >
                          {value}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      {block.note ? <p className="mt-2 text-xs text-muted-foreground">{block.note}</p> : null}
    </div>
  );
}

function EvidenceLink({ block }: { readonly block: Extract<EvidenceBlock, { _tag: "link" }> }) {
  const url = URL.parse(block.url);
  if (url === null || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    return (
      <EvidenceUnavailable>
        <T>The agent provided a link that cannot be opened.</T>
      </EvidenceUnavailable>
    );
  }
  return (
    <button
      type="button"
      className="cursor-pointer text-start text-primary underline underline-offset-2 max-sm:min-h-11"
      onClick={() => void ensureLocalApi().shell.openExternal(url.href)}
    >
      <bdi dir="ltr">{url.href}</bdi>
    </button>
  );
}

function EvidenceQuote({
  block,
  context,
  threadRef,
}: {
  readonly block: Extract<EvidenceBlock, { _tag: "quote" }>;
  readonly context: DecisionEvidenceContext;
  readonly threadRef: ScopedThreadRef;
}) {
  const navigate = useNavigate();
  const parentThreadId = useSideChatParentId(threadRef);
  const message = context.messages.find((candidate) => candidate.id === block.messageId);
  const source = message
    ? decisionEvidenceQuoteSource(message, block.quote)
    : isDecisionReplyMessage(block.messageId) && block.source?.author === "user"
      ? undefined
      : block.source;
  if (!source) {
    return (
      <EvidenceUnavailable>
        <T>The agent quoted text that could not be found in this chat.</T>
      </EvidenceUnavailable>
    );
  }
  return (
    <div>
      <blockquote className="border-s-2 border-border ps-3 whitespace-pre-wrap wrap-anywhere">
        {block.quote}
      </blockquote>
      <p className="mt-1 text-xs text-muted-foreground">
        {source.author === "assistant" ? (
          <T>Assistant</T>
        ) : source.author === "system" ? (
          <T>System</T>
        ) : (
          <T>User</T>
        )}
      </p>
      <button
        type="button"
        className="min-h-11 text-primary underline underline-offset-2"
        onClick={() =>
          openAssistantCitation(
            navigate,
            {
              version: 1,
              ...threadRef,
              messageId: block.messageId,
              text: block.quote,
              start: source.start,
              end: source.start + block.quote.length,
              prefix: source.prefix,
              suffix: source.suffix,
            },
            parentThreadId,
          )
        }
      >
        <T>Go to message</T>
      </button>
    </div>
  );
}

const isEvidencePictureMimeType = Schema.is(DecisionEvidencePictureMimeType);

function EvidencePictures({
  block,
  context,
  threadRef,
}: {
  readonly block: Extract<EvidenceBlock, { _tag: "pictures" }>;
  readonly context: DecisionEvidenceContext;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const pictures = block.images.flatMap((image) => {
    const attachmentId = ChatAttachmentId.make(image.attachmentId);
    if (image.mimeType) return [{ image, attachmentId, mimeType: image.mimeType }];
    for (const message of context.messages) {
      const attachment = message.attachments.find((item) => item.id === attachmentId);
      if (attachment?.type === "image" && isEvidencePictureMimeType(attachment.mimeType)) {
        return [{ image, attachmentId, mimeType: attachment.mimeType }];
      }
    }
    return [];
  });
  const urls = useAssetUrls(
    threadRef.environmentId,
    pictures.map(({ attachmentId }) => ({ _tag: "attachment" as const, attachmentId })),
  );
  const shown = pictures.flatMap((picture, index) => {
    const src = urls[index];
    return src && !failedUrls.has(src) ? [{ ...picture, src }] : [];
  });
  return (
    <div className="grid grid-cols-2 gap-2">
      {shown.length < block.images.length ? (
        <div className="col-span-full">
          <EvidenceUnavailable>
            <T>Some pictures could not be loaded.</T>
          </EvidenceUnavailable>
        </div>
      ) : null}
      {shown.map(({ image, attachmentId, src }, position) => (
        <figure
          // oxlint-disable-next-line react/no-array-index-key -- The same attachment can be cited more than once.
          key={attachmentId + ":" + position}
          className="min-w-0"
        >
          <button
            type="button"
            className="block min-h-11 w-full cursor-zoom-in overflow-hidden rounded-md border border-border"
            aria-label={gt`Enlarge ${image.alt}`}
            onClick={() =>
              context.onExpandImage({
                index: position,
                images: shown.map((entry) => ({
                  src: entry.src,
                  name: entry.image.alt,
                  mimeType: entry.mimeType,
                })),
              })
            }
          >
            <img
              src={src}
              alt={image.alt}
              onError={() => setFailedUrls((previous) => new Set(previous).add(src))}
              className="max-h-64 w-full object-contain object-top"
            />
          </button>
          {image.caption ? <figcaption className="mt-1 text-xs">{image.caption}</figcaption> : null}
        </figure>
      ))}
    </div>
  );
}
