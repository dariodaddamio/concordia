import type { BesideChatShow, BesideChatVersion, ScopedThreadRef } from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, HistoryIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import type { RightPanelSurface } from "../../rightPanelStore";
import { formatFullTimestamp } from "../../timestampFormat";
import { FILE_SURFACE_SUBHEADER_CLASS, FileSurfaceAction } from "../files/fileSurfaceChrome";
import type { AttachPreviewFile } from "../media/mediaContent";
import { Button } from "../ui/button";
import { BesideChatViewer, type BesideChatView } from "./BesideChatViewer";
import { useBesideChatActions } from "./useBesideChatActions";

function sameShow(left: BesideChatShow, right: BesideChatShow) {
  return (
    left.title === right.title &&
    left.items.length === right.items.length &&
    left.items.every((item, index) => {
      const other = right.items[index];
      if (other === undefined || item.id !== other.id || item.caption !== other.caption)
        return false;
      return item.kind === "web"
        ? other.kind === "web" && item.url === other.url
        : other.kind === item.kind && item.attachmentId === other.attachmentId;
    })
  );
}

export default function BesideChatTab({
  threadRef,
  surface,
  onView,
  onAttachFile,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly surface: Extract<RightPanelSurface, { kind: "beside" }>;
  readonly onView: (view: BesideChatView) => void;
  readonly onAttachFile?: AttachPreviewFile | undefined;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { readVersions } = useBesideChatActions();
  const [history, setHistory] = useState<
    ReadonlyArray<BesideChatVersion> | "loading" | "error" | null
  >(null);
  const [choice, setPicked] = useState<{
    readonly surface: typeof surface;
    readonly version: BesideChatVersion;
    readonly view: BesideChatView;
  } | null>(null);
  // Opening the show again from the chat or a question asks for that version, not the last pick.
  const picked = choice?.surface === surface ? choice : null;
  const versions = history === null || typeof history === "string" ? [] : history;
  const position = versions.findLastIndex(({ itemId, show }) => {
    const currentId = picked?.version.itemId ?? surface.versionId;
    return currentId === undefined ? sameShow(show, surface.show) : itemId === currentId;
  });
  const current = versions[position];
  const count = versions.length;

  const openHistory = async () => {
    setHistory("loading");
    const result = await readVersions({
      environmentId: threadRef.environmentId,
      input: { threadId: surface.sourceThreadId ?? threadRef.threadId, showId: surface.show.id },
    });
    setHistory(result._tag === "Success" ? result.value : "error");
  };
  const select = (version: BesideChatVersion | undefined) => {
    if (!version) return;
    const oldItemId = picked?.view.itemId ?? surface.itemId;
    setPicked({
      surface,
      version,
      view: {
        itemId:
          version.show.items.find(({ id }) => id === oldItemId)?.id ?? version.show.items[0]!.id,
        grid: version.show.layout === "grid",
      },
    });
  };

  return (
    <>
      {history !== null ? (
        <div className={FILE_SURFACE_SUBHEADER_CLASS}>
          {history === "loading" ? (
            <span role="status" className="text-xs">
              <T>Loading versions…</T>
            </span>
          ) : history === "error" ? (
            <Button variant="ghost" size="xs" onClick={() => void openHistory()}>
              <T>Retry loading versions</T>
            </Button>
          ) : count === 0 ? (
            <span role="status" className="text-xs">
              <T>No saved versions</T>
            </span>
          ) : (
            <>
              <FileSurfaceAction
                label={gt`Previous version`}
                disabled={position <= 0}
                focusableWhenDisabled
                onPress={() => select(versions[position - 1])}
              >
                <ArrowLeftIcon className="size-3.5 rtl:rotate-180" />
              </FileSurfaceAction>
              {current ? (
                <span role="status" className="min-w-0 truncate text-xs tabular-nums">
                  {gt`${{ position: position + 1 }} of ${{ count }}`}
                  {" · "}
                  <time dateTime={DateTime.formatIso(current.shownAt)}>
                    {formatFullTimestamp(DateTime.formatIso(current.shownAt), timestampFormat)}
                  </time>
                </span>
              ) : null}
              <FileSurfaceAction
                label={gt`Next version`}
                disabled={position < 0 || position >= count - 1}
                focusableWhenDisabled
                onPress={() => select(versions[position + 1])}
              >
                <ArrowRightIcon className="size-3.5 rtl:rotate-180" />
              </FileSurfaceAction>
              <Button
                variant="ghost"
                size="xs"
                disabled={position === count - 1}
                onClick={() => select(versions.at(-1))}
              >
                <T>Newest</T>
              </Button>
            </>
          )}
        </div>
      ) : null}
      <BesideChatViewer
        threadRef={threadRef}
        show={picked?.version.show ?? surface.show}
        view={picked?.view ?? surface}
        onView={(view) => {
          if (picked === null) onView(view);
          else setPicked({ ...picked, view });
        }}
        onAttachFile={onAttachFile}
        headerAction={
          <FileSurfaceAction
            label={gt`Show versions`}
            pressed={history !== null}
            onPress={() => {
              if (history === null) void openHistory();
              else setHistory(null);
            }}
          >
            <HistoryIcon className="size-3.5" />
          </FileSurfaceAction>
        }
      />
    </>
  );
}
