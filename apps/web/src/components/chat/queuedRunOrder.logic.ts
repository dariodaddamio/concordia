export interface VerticalSpan {
  readonly top: number;
  readonly bottom: number;
}

/** Null when the move changes nothing. A null `beforeRunId` means the end of the queue. */
export function moveQueuedRun<Id extends string>(
  order: ReadonlyArray<Id>,
  runId: Id,
  toIndex: number,
): { readonly order: ReadonlyArray<Id>; readonly beforeRunId: Id | null } | null {
  const from = order.indexOf(runId);
  if (from === -1) return null;
  const to = Math.max(0, Math.min(order.length - 1, toIndex));
  if (to === from) return null;
  const rest = order.filter((id) => id !== runId);
  return {
    order: [...rest.slice(0, to), runId, ...rest.slice(to)],
    beforeRunId: rest[to] ?? null,
  };
}

/** The runs in a held order: gone runs drop out, and new ones follow in the server's order. */
export function holdQueueOrder<Id extends string>(
  server: ReadonlyArray<Id>,
  held: ReadonlyArray<Id> | null,
): ReadonlyArray<Id> {
  if (held === null) return server;
  const present = new Set(server);
  const known = new Set(held);
  return [...held.filter((id) => present.has(id)), ...server.filter((id) => !known.has(id))];
}

export interface PendingQueueOrder<Id extends string> {
  readonly moveId: number;
  readonly order: ReadonlyArray<Id>;
  /** The move's commit sequence, or null while the server has not answered. */
  readonly acceptedAt: number | null;
}

/**
 * The place a dragged message takes: it passes a neighbor once its leading edge crosses the
 * neighbor's middle, so short and tall messages both give way when they look covered.
 */
export function queueDropIndex(
  rows: ReadonlyArray<VerticalSpan>,
  from: number,
  dragged: VerticalSpan,
): number {
  const middle = (index: number) => (rows[index]!.top + rows[index]!.bottom) / 2;
  let index = from;
  while (index + 1 < rows.length && dragged.bottom > middle(index + 1)) index += 1;
  if (index !== from) return index;
  while (index > 0 && dragged.top < middle(index - 1)) index -= 1;
  return index;
}

const SCROLL_EDGE = 64;
const SCROLL_START_DISTANCE = 16;
const MAX_SCROLL_SPEED = 0.9;

/**
 * Pixels per millisecond, negative for up. Only the queue's own hidden part scrolls into view:
 * past its first or last message the rest of the chat stays put.
 */
export function queueScrollSpeed(input: {
  readonly pointerY: number;
  readonly startY: number;
  readonly view: VerticalSpan;
  readonly list: VerticalSpan;
}): number {
  const { pointerY, startY, view, list } = input;
  const edge = Math.min(SCROLL_EDGE, (view.bottom - view.top) / 4);
  // Handles often start next to the composer, so scrolling waits for a move beyond the start.
  const above = Math.min(view.top + edge, startY - SCROLL_START_DISTANCE) - pointerY;
  const below = pointerY - Math.max(view.bottom - edge, startY + SCROLL_START_DISTANCE);
  if (above > 0 && list.top < view.top) return -MAX_SCROLL_SPEED * Math.min(1, above / edge);
  if (below > 0 && list.bottom > view.bottom) return MAX_SCROLL_SPEED * Math.min(1, below / edge);
  return 0;
}
