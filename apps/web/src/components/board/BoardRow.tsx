import type { BoardListSection } from "@concordia/contracts";
import { useGT, useMessages } from "gt-react";
import { Fragment, type ReactNode, type Ref, useId } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { firstPlainLine } from "../../lib/firstPlainLine";
import { cn } from "../../lib/utils";
import { formatDayHeading, formatShortTimestamp } from "../../timestampFormat";

/** What reading one line needs: an answer can be a page of Markdown. */
const LINE_SOURCE_CHARS = 600;

/** One entry in two or three lines. The whole row is its button; what `children` holds unfolds. */
export function BoardRow({
  id,
  ref,
  text,
  answer,
  note,
  about,
  at,
  onClick,
  action,
  expanded,
  children,
}: {
  readonly id: string;
  readonly ref?: Ref<HTMLLIElement>;
  readonly text: string;
  /** The answer as Markdown, of which the row shows the first line. */
  readonly answer: string | undefined;
  /** Stands in for an answer without text. */
  readonly note: string | null;
  /** Where the entry is from, in a list of more than one place. */
  readonly about?: ReadonlyArray<string>;
  readonly at: string;
  readonly onClick: () => void;
  readonly action?: ReactNode;
  /** Absent for a row that leads elsewhere. */
  readonly expanded?: boolean;
  readonly children?: ReactNode;
}) {
  const detailsId = useId();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const line = answer === undefined ? note : firstPlainLine(answer.slice(0, LINE_SOURCE_CHARS));
  return (
    <li ref={ref} data-board-entry={id}>
      <div className="relative flex items-start gap-2 rounded-md px-2 py-2 hover:bg-accent/60">
        <button
          type="button"
          data-board-row
          aria-expanded={expanded}
          aria-controls={expanded ? detailsId : undefined}
          onClick={onClick}
          className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-start outline-hidden after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        >
          <span className="flex w-full items-start gap-3">
            <span
              dir="auto"
              className={cn(
                "min-w-0 flex-1 font-semibold text-foreground wrap-anywhere",
                expanded ? "whitespace-pre-line" : "line-clamp-2",
              )}
            >
              {text}
            </span>
            <time
              dateTime={at}
              className="shrink-0 text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {formatShortTimestamp(at, timestampFormat)}
            </time>
          </span>
          {line && !(expanded && answer !== undefined) ? (
            <span dir="auto" className="block w-full truncate text-muted-foreground">
              {line}
            </span>
          ) : null}
          {about && about.length > 0 ? (
            <span className="flex w-full min-w-0 gap-1.5 text-xs text-muted-foreground">
              {about.map((part, index) => (
                <Fragment key={part}>
                  {index > 0 ? <span aria-hidden>·</span> : null}
                  <span dir="auto" className={index === about.length - 1 ? "truncate" : "shrink-0"}>
                    {part}
                  </span>
                </Fragment>
              ))}
            </span>
          ) : null}
        </button>
        {action}
      </div>
      {expanded ? (
        <div id={detailsId} className="flex max-w-prose flex-col gap-3 px-2 pb-3">
          {children}
        </div>
      ) : null}
    </li>
  );
}

/** Rows, newest first, under a heading for each day. */
export function BoardDays<Entry>({
  entries,
  atOf,
  children,
}: {
  readonly entries: ReadonlyArray<Entry>;
  readonly atOf: (entry: Entry) => string;
  readonly children: (entry: Entry) => ReactNode;
}) {
  const m = useMessages();
  const headingId = useId();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const days = new Map<string, Array<Entry>>();
  for (const entry of entries) {
    const day = formatDayHeading(atOf(entry), nowMs, m);
    const rows = days.get(day);
    if (rows === undefined) days.set(day, [entry]);
    else rows.push(entry);
  }
  return [...days].map(([day, rows], index) => (
    <section key={day} aria-labelledby={`${headingId}-${index}`}>
      <h3
        id={`${headingId}-${index}`}
        className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground"
      >
        {day}
      </h3>
      <ul className="flex flex-col gap-0.5">{rows.map(children)}</ul>
    </section>
  ));
}

/** The names of the three lists, as the bar and a hit of the search show them. */
export function useBoardSectionLabels(): Readonly<Record<BoardListSection, string>> {
  const gt = useGT();
  return {
    answered: gt({ context: "list of answered questions on a board" })`Answers`,
    decided: gt({ context: "list of what was decided, on a board" })`Decisions`,
    open: gt({ context: "list of questions without an answer, on a board" })`Open`,
  };
}
