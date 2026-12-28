import {
  ChatAttachmentId,
  DecisionEvidencePictureMimeType,
  decisionEvidenceQuoteSource,
  isDecisionReplyMessage,
  type BesideChatShow,
  type DecisionCommandRef,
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

export interface QuestionDetailsTab {
  readonly inFront: boolean;
  /** Opens the tab once for each question. */
  readonly present: (requestId: string, question: OrchestrationV2UserInputQuestion) => void;
  readonly open: (question: OrchestrationV2UserInputQuestion) => void;
  readonly retire: () => void;
}

export interface DecisionEvidenceContext {
  readonly messages: ThreadStructure["messages"];
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
  /** Opens pictures beside the chat. Absent where the panel would cover the question. */
  readonly onShowPictures?: ((show: BesideChatShow, itemId: string) => void) | undefined;
  /** Puts what a question is about in front, at the item an option means. */
  readonly onShowAbout?:
    | ((requestId: string, question: OrchestrationV2UserInputQuestion, itemId?: string) => void)
    | undefined;
  /** The tab with a question's long part. Absent where the panel would cover the question. */
  readonly details?: QuestionDetailsTab | undefined;
  readonly request: PendingUserInput;
  /** Appends to the typed answer. Returns false when the answer takes no text now. */
  readonly onAddToAnswer: (text: string) => boolean;
}

type EvidenceBlock = NonNullable<OrchestrationV2QuestionEvidence["blocks"]>[number];

export function DecisionEvidence({
  evidence,
  compact,
  context,
  threadRef,
}: {
  readonly evidence: OrchestrationV2QuestionEvidence;
  readonly compact: boolean;
  readonly context: DecisionEvidenceContext | undefined;
  readonly threadRef: ScopedThreadRef;
}) {
  const question = context?.request.questions.find((entry) => entry.evidence === evidence);
  const pictures = useEvidencePictures({ evidence, title: question?.header, context, threadRef });
  return evidence.blocks?.map((block, index) => (
    <EvidenceSection
      // oxlint-disable-next-line react/no-array-index-key -- Blocks never reorder within a question.
      key={index}
      block={block}
      commandRef={
        context && question
          ? {
              threadId: threadRef.threadId,
              requestId: context.request.requestId,
              questionId: question.id,
              blockIndex: index,
            }
          : null
      }
      answerTakesText={question?.allowCustomAnswer !== false}
      compact={compact}
      context={context}
      threadRef={threadRef}
      pictures={{
        ...pictures,
        shown: pictures.shown.filter((picture) => picture.blockIndex === index),
      }}
    />
  ));
}

function EvidenceUnavailable({ children }: { readonly children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function EvidenceTable({
  block,
  compact,
}: {
  readonly block: Extract<EvidenceBlock, { _tag: "table" }>;
  readonly compact: boolean;
}) {
  const columnClass = (index: number) =>
    cn(
      "min-w-0 px-2 text-start",
      block.columnStyles?.[index] === "number" && "tabular-nums @sm/decision:text-end",
    );
  return (
    <div>
      <h3 className={cn("mb-2 text-sm font-medium", compact && "mb-1")}>{block.title}</h3>
      <table
        aria-label={block.title}
        role="table"
        className="block w-full text-xs @sm/decision:table @sm/decision:border-separate @sm/decision:border-spacing-0"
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
                  compact && "py-1",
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
                        compact && "py-1",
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
                  compact && "py-1",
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
                        compact && "leading-snug @sm/decision:py-0.5 @sm/decision:leading-tight",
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

function EvidenceSection({
  block,
  commandRef,
  answerTakesText,
  compact,
  context,
  threadRef,
  pictures,
}: {
  readonly block: EvidenceBlock;
  readonly commandRef: DecisionCommandRef | null;
  readonly answerTakesText: boolean;
  readonly compact: boolean;
  readonly context: DecisionEvidenceContext | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly pictures: ReturnType<typeof useEvidencePictures>;
}) {
  let content: ReactNode;
  switch (block._tag) {
    case "table":
      return <EvidenceTable block={block} compact={compact} />;
    case "quote":
      content = <EvidenceQuote block={block} context={context} threadRef={threadRef} />;
      break;
    case "pictures":
      content = <EvidencePictures block={block} pictures={pictures} />;
      break;
    case "link": {
      const url = URL.parse(block.url);
      if (
        url === null ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      ) {
        return (
          <EvidenceUnavailable>
            <T>The agent provided a link that cannot be opened.</T>
          </EvidenceUnavailable>
        );
      }
      return (
        <button
          data-decision-evidence-block="link"
          type="button"
          className="min-h-11 text-start text-primary underline underline-offset-2"
          onClick={() => void ensureLocalApi().shell.openExternal(url.href)}
        >
          <bdi>{block.label}</bdi>{" "}
          <bdi dir="ltr" className="text-muted-foreground">
            ({url.host})
          </bdi>
        </button>
      );
    }
    case "command":
      content = (
        <DecisionCommand
          // Another question's command must not show this one's output.
          key={JSON.stringify([commandRef, block.command])}
          environmentId={threadRef.environmentId}
          commandRef={commandRef}
          command={block.command}
          recordedOutput={block.output}
          onAddToAnswer={answerTakesText ? context?.onAddToAnswer : undefined}
        />
      );
      break;
  }
  return (
    <div data-decision-evidence-block={block._tag}>
      {block.title ? <h3 className="mb-2 text-sm font-medium">{block.title}</h3> : null}
      {content}
    </div>
  );
}

function EvidenceQuote({
  block,
  context,
  threadRef,
}: {
  readonly block: Extract<EvidenceBlock, { _tag: "quote" }>;
  readonly context: DecisionEvidenceContext | undefined;
  readonly threadRef: ScopedThreadRef;
}) {
  const navigate = useNavigate();
  const parentThreadId = useSideChatParentId(threadRef);
  const message = context?.messages.find((candidate) => candidate.id === block.messageId);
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

/** The pictures of all of a question's blocks are one set to go through. */
function useEvidencePictures({
  evidence,
  title,
  context,
  threadRef,
}: {
  readonly evidence: OrchestrationV2QuestionEvidence;
  readonly title: string | undefined;
  readonly context: DecisionEvidenceContext | undefined;
  readonly threadRef: ScopedThreadRef;
}) {
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const blocks = (evidence.blocks ?? []).flatMap((block, blockIndex) =>
    block._tag === "pictures" ? [{ block, blockIndex }] : [],
  );
  const pictures = blocks.flatMap(({ block, blockIndex }) =>
    block.images.flatMap((image) => {
      const attachmentId = ChatAttachmentId.make(image.attachmentId);
      if (image.mimeType) return [{ blockIndex, image, attachmentId, mimeType: image.mimeType }];
      for (const message of context?.messages ?? []) {
        const attachment = message.attachments.find((item) => item.id === attachmentId);
        if (attachment?.type === "image" && isEvidencePictureMimeType(attachment.mimeType)) {
          return [{ blockIndex, image, attachmentId, mimeType: attachment.mimeType }];
        }
      }
      return [];
    }),
  );
  const urls = useAssetUrls(
    threadRef.environmentId,
    pictures.map(({ attachmentId }) => ({ _tag: "attachment" as const, attachmentId })),
  );
  const shown = pictures
    .flatMap((picture, index) => {
      const src = urls[index];
      return src && !failedUrls.has(src) ? [{ ...picture, src }] : [];
    })
    .map((picture, position) => ({ ...picture, position }));
  const open = (position: number) => {
    const [first] = shown;
    if (!context || !first) return;
    if (!context.onShowPictures) {
      context.onExpandImage({
        index: position,
        images: shown.map((entry) => ({
          src: entry.src,
          name: entry.image.alt,
          mimeType: entry.mimeType,
        })),
      });
      return;
    }
    const [only, ...others] = blocks;
    const setTitle = others.length === 0 ? only?.block.title : title;
    context.onShowPictures(
      {
        id: `pictures-${first.attachmentId.slice(-40)}`,
        title: (setTitle ?? first.image.alt).slice(0, 120),
        items: shown.map(({ image, attachmentId, mimeType }, index) => ({
          id: String(index + 1),
          kind: "image" as const,
          attachmentId,
          name: image.alt.slice(0, 200),
          mimeType,
          caption: image.caption?.slice(0, 200) ?? image.alt.slice(0, 200),
        })),
      },
      String(position + 1),
    );
  };
  const markFailed = (src: string) => setFailedUrls((previous) => new Set(previous).add(src));
  return { shown, open, markFailed };
}

function EvidencePictures({
  block,
  pictures: { shown, open, markFailed },
}: {
  readonly block: Extract<EvidenceBlock, { _tag: "pictures" }>;
  readonly pictures: ReturnType<typeof useEvidencePictures>;
}) {
  const gt = useGT();
  return (
    <div className="grid grid-cols-2 gap-2">
      {shown.length < block.images.length ? (
        <div className="col-span-full">
          <EvidenceUnavailable>
            <T>Some pictures could not be loaded.</T>
          </EvidenceUnavailable>
        </div>
      ) : null}
      {shown.map(({ image, attachmentId, src, position }) => (
        <figure
          // The same attachment can be cited more than once.
          key={attachmentId + ":" + position}
          data-decision-evidence-block="picture"
          className="min-w-0"
        >
          <button
            type="button"
            className="block min-h-11 w-full overflow-hidden rounded-md border border-border"
            aria-label={gt`Enlarge ${image.alt}`}
            onClick={() => open(position)}
          >
            <img
              src={src}
              alt={image.alt}
              onError={() => markFailed(src)}
              className="max-h-64 w-full object-contain object-top"
            />
          </button>
          {image.caption ? <figcaption className="mt-1 text-xs">{image.caption}</figcaption> : null}
        </figure>
      ))}
    </div>
  );
}
