import { PINCH_METHOD } from "./protocol.ts";

/** Without a new pinch for this long, the page's next resize is not the zoom of one. */
const ZOOM_LATENCY_MS = 500;

/** The character at a point, so that a line of text stays although the lines break elsewhere. */
function characterAt(x, y) {
  const caret = document.caretPositionFromPoint?.(x, y);
  const node = caret?.offsetNode;
  if (node?.nodeType !== Node.TEXT_NODE || node.length === 0) return null;
  const range = document.createRange();
  const start = Math.min(caret.offset, node.length - 1);
  range.setStart(node, start);
  range.setEnd(node, start + 1);
  const box = range.getBoundingClientRect();
  // Between two lines the nearer one counts; far from any text the element itself has to do.
  return y >= box.top - box.height && y <= box.bottom + box.height ? range : null;
}

const share = (at, start, size) => (size === 0 ? 0 : (at - start) / size);

/** Scrolls whatever can scroll around `element` until `distance` says the place is back. */
function scrollBack(element, distance) {
  for (let at = element; at; at = at.parentElement ?? at.getRootNode().host) {
    const style = getComputedStyle(at);
    const page = at === document.documentElement;
    if (page || /auto|scroll/.test(style.overflowX + style.overflowY)) {
      const { left, top } = distance();
      (page ? window : at).scrollBy({ left, top, behavior: "instant" });
    }
    // The page cannot scroll what is fixed to its window.
    if (style.position === "fixed") return;
  }
}

/**
 * A pinch over a page stays in its frame, so the page passes it on, unless it zooms something
 * itself. The host's zoom changes the size of the page's window, and the page then scrolls the
 * place under the pointer back to where it was.
 */
export function listenForPinch() {
  let held = null;
  window.addEventListener(
    "wheel",
    (event) => {
      if (!event.isTrusted || !event.ctrlKey || event.defaultPrevented) {
        held = null;
        return;
      }
      event.preventDefault();
      // The pointer in shares of the window, which zoom does not change.
      const x = event.clientX / innerWidth;
      const y = event.clientY / innerHeight;
      const goesOn =
        held?.element.isConnected &&
        event.timeStamp - held.at < ZOOM_LATENCY_MS &&
        Math.abs(event.screenX - held.screenX) < 1 &&
        Math.abs(event.screenY - held.screenY) < 1;
      if (goesOn) held.at = event.timeStamp;
      else {
        const element = event.composedPath()[0];
        const box = element.getBoundingClientRect();
        const line = characterAt(event.clientX, event.clientY) ?? element;
        const lineBox = line.getBoundingClientRect();
        held = {
          element,
          line,
          x,
          y,
          shareX: share(event.clientX, box.left, box.width),
          shareY: share(event.clientY, lineBox.top, lineBox.height),
          screenX: event.screenX,
          screenY: event.screenY,
          at: event.timeStamp,
        };
      }
      window.parent.postMessage(
        { jsonrpc: "2.0", method: PINCH_METHOD, params: { deltaY: event.deltaY } },
        "*",
      );
    },
    { passive: false },
  );
  window.addEventListener("resize", () => {
    if (!held?.element.isConnected || performance.now() - held.at > ZOOM_LATENCY_MS) return;
    const { element, line, x, y, shareX, shareY } = held;
    scrollBack(element, () => {
      const box = element.getBoundingClientRect();
      const lineBox = line.getBoundingClientRect();
      return {
        left: box.left + shareX * box.width - x * innerWidth,
        top: lineBox.top + shareY * lineBox.height - y * innerHeight,
      };
    });
  });
}
