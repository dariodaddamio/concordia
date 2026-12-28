// Page-side source: the server compiles without DOM types. Playwright runs it in its isolated world,
// which the page can't read or change. That world keeps the listed elements, so a ref names one
// element, never a selector another could match. An engine can only return elements, so the list
// comes back as the text of a detached one, with \u0001 and \u0002 around each field's value.
const STORE_SCRIPT = String.raw`
const store = globalThis.__concordiaPageList ??= { id: "", items: [] };
const parentOf = (el) => {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
};
const childrenOf = (el) => {
  if (el.shadowRoot) return el.shadowRoot.childNodes;
  if (el.localName === "slot") {
    const assigned = el.assignedNodes();
    if (assigned.length) return assigned;
  }
  return el.childNodes;
};
const squash = (text) => (text ?? "").replace(/\s+/g, " ").trim();
// A form answers its own properties with fields of that name, such as title or id; attributes stay true.
const attr = (el, name) => el.getAttribute(name) ?? "";
const hrefOf = (el) => {
  const href = el.getAttribute("href") ?? el.getAttribute("xlink:href");
  return href === null ? "" : href;
};
const ownLabel = (el) =>
  squash(
    (el.getAttribute("aria-label") ?? "") + " " +
      (el.isContentEditable || /^(input|select|textarea)$/.test(el.localName) ? el.getAttribute("name") ?? "" : el.textContent),
  ).slice(0, 400);
const ROW_ROLES = /^(row|option|listitem|treeitem|article|menuitem|gridcell)$/;
/** The repeated block an element sits in: lists reuse a row's nodes for another row. */
const rowOf = (el) => {
  let node = el;
  for (let depth = 0; node && depth < 8; depth += 1, node = parentOf(node)) {
    if (/^(li|tr)$/.test(node.localName) || ROW_ROLES.test(node.getAttribute("role") ?? "")) return node;
    const like = (other) => other && other.localName === node.localName && attr(other, "class") === attr(node, "class");
    if (node.localName.length && node !== el && (like(node.nextElementSibling) || like(node.previousElementSibling))) return node;
  }
  return null;
};
/** The first texts outside controls name a row. Later ones, such as prices and ages, may tick. */
const rowKey = (el) => {
  const row = rowOf(el);
  if (!row) return "";
  const texts = [];
  const visit = (node) => {
    if (texts.length > 1) return;
    if (node.nodeType === 3) {
      const text = squash(node.data);
      if (text) texts.push(text.slice(0, 200));
    } else if (node.nodeType === 1 && !/^(button|select|textarea|style|script|svg)$/.test(node.localName)) {
      for (const child of childrenOf(node)) visit(child);
    }
  };
  visit(row);
  return [attr(row, "id"), row.getAttribute("data-id"), row.getAttribute("data-key"), ...texts].join("\n");
};
/** Counters and ages change in a label without it naming something else. */
const identityOf = (el) => [hrefOf(el), ownLabel(el).replace(/\d+/g, "#"), rowKey(el)].join("\n\n");
const refElements = (ref) => {
  const [id, index] = ref.split("-");
  const item = id === store.id ? store.items[Number(index) - 1] : undefined;
  if (!item?.el.isConnected || (item.identity !== null && identityOf(item.el) !== item.identity)) return [];
  // Some pages lay their invisible checkbox over its label, where it takes the click.
  const { control } = item;
  if (control?.isConnected) {
    const { left, top, width, height } = item.el.getBoundingClientRect();
    if (deepHit(left + width / 2, top + height / 2) === control) return [control];
  }
  return [item.el];
};
/** Scrolling to an element can make a list reuse it, so a click is checked once more as it arrives. */
const guardClick = (ref) => {
  store.guard?.stop();
  const events = new AbortController();
  const guard = { blocked: false, stop: () => events.abort() };
  // A click that never came must not leave this waiting for a person's.
  const signal = AbortSignal.any([events.signal, AbortSignal.timeout(15000)]);
  let same;
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick", "dblclick", "contextmenu"]) {
    addEventListener(type, (event) => {
      if (!event.isTrusted) return;
      same ??= refElements(ref).length > 0;
      if (same) return;
      guard.blocked = true;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, signal });
  }
  store.guard = guard;
};
const guardVerdict = () => {
  const blocked = store.guard?.blocked === true;
  store.guard?.stop();
  store.guard = undefined;
  return blocked;
};
const answerWith = (value) => {
  const holder = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
  holder.textContent = JSON.stringify(value);
  return holder;
};
const deepHit = (x, y) => {
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return hit;
};
`;

const LIST_SCRIPT = String.raw`
const MAX_NODES = 80000;
const MAX_MS = 2500;
const LABEL_CHARS = 300;
const OPTIONS_SHOWN = 12;
const VALUE_CHARS = 4000;

const listPage = (id) => {
  const items = [];
  const view = { width: innerWidth, height: innerHeight };
  const root = document.documentElement;
  const started = performance.now();
  const notes = { canvases: 0, pictures: 0, closed: 0, embeds: 0, behind: 0, cut: false, gap: false };
  let nodes = 0;

  // Page text can never look like a ref of this snapshot, and carries no invisible characters.
  const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb\ue000-\uf8ff]|\udb40[\udc00-\udfff]/g;
  const plain = (text) => (text ?? "").replace(INVISIBLE, "").replaceAll("[" + id, "(" + id);
  const clean = (text) => squash(plain(text));

  const EVERYWHERE = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity };
  const NOWHERE = { l: 0, t: 0, r: 0, b: 0 };
  const cross = (a, b) => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) });
  const rectOf = (box) => ({ l: box.left, t: box.top, r: box.right, b: box.bottom });
  // Content clipped to a pixel is meant for screen readers only.
  const hasArea = (box) => box.r - box.l > 1 && box.b - box.t > 1;
  const isEmpty = (box) => box.r - box.l <= 0 || box.b - box.t <= 0;

  const rootStyle = getComputedStyle(root);
  const rtl = rootStyle.direction === "rtl" || (document.body && getComputedStyle(document.body).direction === "rtl");
  // Scrolling reaches everything right of and below the start, and nothing before it.
  const reachable = {
    l: rtl ? -Infinity : -scrollX,
    r: rtl ? root.clientWidth - scrollX : Infinity,
    t: -scrollY,
    b: Infinity,
  };
  const viewport = { l: 0, t: 0, r: view.width, b: view.height };
  const alphaOf = (color) => {
    const parts = /^rgba\(.*[,/]\s*([\d.]+%?)\)$/.exec(color);
    if (parts) return parseFloat(parts[1]) / (parts[1].endsWith("%") ? 100 : 1);
    const slash = /\/\s*([\d.]+%?)\s*\)$/.exec(color);
    return slash ? parseFloat(slash[1]) / (slash[1].endsWith("%") ? 100 : 1) : color === "transparent" ? 0 : 1;
  };
  /** Colours a person can't tell apart. */
  const alike = (one, other) => {
    const [a, b] = [one, other].map((color) => /^rgba?\(([\d.]+), ?([\d.]+), ?([\d.]+)/.exec(color ?? "")?.slice(1).map(Number));
    return a !== undefined && b !== undefined ? a.every((value, i) => Math.abs(value - b[i]) < 10) : one === other;
  };
  const clipsAll = (style) =>
    (style.clip !== "auto" && /^rect\(((\d+)px,? ?)(\2px,? ?){3}\)$/.test(style.clip)) ||
    /^(inset\((5\d|[6-9]\d|100)(\.\d+)?%|circle\(0(px|%)?[ )])/.test(style.clipPath);

  const START = { none: false, opacity: 1, clip: reachable, absolute: reachable, fixed: viewport, inert: false, background: null };
  const looks = new Map();
  const look = (el) => {
    const known = looks.get(el);
    if (known) return known;
    const parent = parentOf(el);
    const up = parent ? look(parent) : START;
    const style = getComputedStyle(el);
    const contents = style.display === "contents";
    const none = up.none || (!contents && !el.checkVisibility());
    const position = style.position;
    const outer = position === "fixed" ? up.fixed : position === "absolute" ? up.absolute : up.clip;
    const box = none || contents ? NOWHERE : rectOf(el.getBoundingClientRect());
    let clip = outer;
    let absolute = up.absolute;
    let fixed = up.fixed;
    if (!none && !contents) {
      if (clipsAll(style)) clip = NOWHERE;
      else if (el !== root && el !== document.body && !/^inline$/.test(style.display)) {
        // A box that scrolls shows all it holds in time; one that hides overflow does not.
        const inside = cross(outer, box);
        const axis = (overflow, from, to) =>
          overflow === "visible" ? [clip[from], clip[to]]
            : /^(auto|scroll)$/.test(overflow) ? (hasArea(inside) ? [-Infinity, Infinity] : [0, 0])
            : [inside[from], inside[to]];
        const [l, r] = axis(style.overflowX, "l", "r");
        const [t, b] = axis(style.overflowY, "t", "b");
        clip = { l, t, r, b };
      }
      const contains = style.transform !== "none" || style.filter !== "none" || style.perspective !== "none" ||
        style.translate !== "none" || style.scale !== "none" || style.rotate !== "none" ||
        /transform|filter/.test(style.willChange) || /paint|layout|strict|content/.test(style.contain);
      if (position !== "static" || contains) absolute = clip;
      if (contains) fixed = clip;
    }
    const filled = style.backgroundImage !== "none" ? "image" : alphaOf(style.backgroundColor) > 0.9 ? style.backgroundColor : null;
    const state = {
      none, style, box, outer, clip, absolute, fixed, contents,
      opacity: up.opacity * Number(style.opacity),
      visible: style.visibility === "visible",
      inert: up.inert || el.hasAttribute("inert"),
      background: filled ?? up.background,
      ownFill: filled,
    };
    looks.set(el, state);
    return state;
  };
  const drawn = (state) => !state.none && state.visible && state.opacity > 0.05;
  const isShown = (el) => {
    const state = look(el);
    if (!drawn(state)) return false;
    if (!isEmpty(state.box)) return hasArea(cross(state.box, state.outer));
    // An empty box can still have content drawn outside it.
    for (const child of childrenOf(el)) {
      if (child.nodeType === 1 ? isShown(child) : child.nodeType === 3 && textShown(child, state)) return true;
    }
    return false;
  };
  const range = document.createRange();
  const textBox = (node) => {
    range.selectNodeContents(node);
    return rectOf(range.getBoundingClientRect());
  };
  const textShown = (node, state) => {
    if (!drawn(state) || !/\S/.test(node.data)) return false;
    const { style } = state;
    if (parseFloat(style.fontSize) < 3) return false;
    if (alphaOf(style.webkitTextFillColor || style.color) < 0.05 && style.textShadow === "none" &&
      !/text/.test(style.webkitBackgroundClip + style.backgroundClip)) return false;
    return hasArea(cross(textBox(node), state.clip));
  };

  const inTopLayer = (el) => el.matches(":modal, :popover-open, :fullscreen");
  const isLayer = (el) => look(el).style.position === "fixed" || inTopLayer(el);
  const layerOf = (el) => {
    let node = el;
    while (node && !isLayer(node)) node = parentOf(node);
    return node;
  };
  // Something over the whole page blocks it, whatever markup it uses: no point reaches the flow.
  const front = new Set();
  let blocked = true;
  for (let row = 0; row < 7 && blocked; row += 1) {
    for (let column = 0; column < 7; column += 1) {
      const hit = deepHit(((column + 0.5) / 7) * view.width, ((row + 0.5) / 7) * view.height);
      const layer = hit && layerOf(hit);
      if (!layer) { blocked = false; break; }
      front.add(layer);
    }
  }
  const reached = (el) => {
    const { l, t, r, b } = cross(look(el).box, viewport);
    if (r <= l || b <= t) return false;
    return [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].some(([x, y]) => {
      const hit = deepHit(l + (r - l) * x, t + (b - t) * y);
      return hit !== null && layerOf(hit) === el;
    });
  };

  // What a stylesheet shows once something is hovered: trigger element to the elements it reveals.
  const revealed = new Map();
  const readRules = (rules, depth) => {
    for (const rule of rules) {
      if (performance.now() - started > MAX_MS / 4) return;
      if (rule.cssRules?.length && depth < 6 && !(rule instanceof CSSStyleRule)) {
        if (!(rule instanceof CSSMediaRule) || matchMedia(rule.conditionText).matches || /hover/.test(rule.conditionText))
          readRules(rule.cssRules, depth + 1);
        continue;
      }
      const selector = rule.selectorText;
      if (!selector || !selector.includes(":hover")) continue;
      const { style } = rule;
      if (!(style.opacity || style.visibility || style.display) || style.display === "none" || style.opacity === "0") continue;
      for (const part of selector.split(/,(?![^(]*\))/)) {
        const at = part.lastIndexOf(":hover");
        if (at < 0) continue;
        const trigger = part.slice(0, at).replaceAll(":hover", "").trim();
        const target = part.replaceAll(":hover", "").trim();
        if (!trigger || trigger === target || /[>+~]$/.test(trigger)) continue;
        try {
          for (const el of [...document.querySelectorAll(target)].slice(0, 300)) {
            if (isShown(el)) continue;
            let owner = el.parentElement;
            while (owner && !owner.matches(trigger)) owner = owner.parentElement;
            owner ??= el.previousElementSibling?.matches(trigger) ? el.previousElementSibling : null;
            if (!owner || !isShown(owner)) continue;
            if (!revealed.has(owner)) revealed.set(owner, new Set());
            revealed.get(owner).add(el);
          }
        } catch {}
      }
    }
  };
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    try { readRules(sheet.cssRules, 0); } catch {}
  }

  const isField = (el) => /^(input|select|textarea)$/.test(el.localName);
  const labelsOf = (el) => (isField(el) ? [...(el.labels ?? [])] : []);
  const byId = (el, name) => (el.getAttribute(name) ?? "").split(/\s+/).filter(Boolean)
    .map((key) => el.getRootNode().getElementById?.(key)).filter(Boolean);
  const pointed = (el, name) => clean(byId(el, name).map((other) => other.textContent).join(" "));
  const hintLabel = (el) => pointed(el, "aria-labelledby") || clean(el.getAttribute("aria-label"));
  const iconName = (el) => {
    const use = el.localName === "svg" ? el.querySelector("use") : null;
    const linked = /#(?:icon[-_])?([\w-]+)$/.exec(use ? hrefOf(use) : "")?.[1];
    if (linked) return clean(linked.replace(/[-_]+/g, " "));
    const classes = attr(el, "class");
    const named = /(?:^|\s)(?:fa|fas|far|bi|mdi|ti|ri|lucide|octicon|glyphicon|icon|codicon)-([a-z][\w-]*)/i.exec(classes)?.[1];
    return named && /^[a-z][a-z-]{1,30}\d{0,2}$/.test(named) && !/^(solid|regular|brands|fw|lg|sm|xs)$/.test(named) ? clean(named.replace(/[-_]+/g, " ")) : "";
  };
  const fileName = (src) => {
    // Other addresses, such as map tiles and image services, say nothing about the picture.
    const name = /([^/?#]*\.(?:png|jpe?g|gif|svg|webp|avif))(?:[?#].*)?$/i.exec(src ?? "")?.[1] ?? "";
    try { return clean(decodeURIComponent(name)).slice(0, 60); } catch { return ""; }
  };

  // A piece is a string, a listed thing, or a frame. Consecutive inline pieces form one line.
  let out = [];
  let buffer = [];
  let mute = 0;
  let behind = blocked;
  let inRow = 0;
  let firstInView = -1;
  const scrollers = [{ el: null, spans: [] }];
  const span = (box) => {
    if (isEmpty(box)) return;
    scrollers.at(-1).spans.push([box.t, box.b]);
    if (firstInView < 0 && box.b > 0 && box.t < view.height && scrollY > 0) firstInView = lineCount();
  };
  let nested = 0;
  const lineCount = () => (nested ? firstInView : out.length);
  const text = (value) => { if (!mute && !behind) buffer.push(value); };
  const stateText = (piece) => (piece.states.length ? " — " + piece.states.join("; ") : "");
  const inline = (piece) =>
    typeof piece === "string" ? piece
      : "[" + piece.ref + (piece.kind === "link" ? "" : " " + piece.kind) + ": " + (piece.label || "(no label)") + stateText(piece) + "]";
  const block = (piece) => "[" + piece.ref + "] " + piece.kind + " " + (piece.label || "(no label)") + stateText(piece);
  const PRE_LINE = "\u0005";
  const PRE_SPACE = "\u0006";
  const flush = (prefix = "") => {
    const pieces = buffer.filter((piece) => typeof piece !== "string" || piece !== "");
    buffer = [];
    const things = pieces.filter((piece) => typeof piece !== "string");
    const bare = things.length === 1 && pieces.every((piece) => typeof piece !== "string" || !piece.trim());
    const joined = bare ? (prefix || inRow ? inline(things[0]) : block(things[0])) : pieces.map(inline).join("");
    for (const line of joined.split(PRE_LINE)) {
      const value = squash(line).replaceAll(PRE_SPACE, " ").trimEnd();
      if (value.trim()) out.push({ text: prefix + value });
    }
  };
  /** Runs a walk with its own output, and returns the lines it made. */
  const capture = (run) => {
    const before = [out, buffer];
    out = [];
    buffer = [];
    nested += 1;
    run();
    flush();
    nested -= 1;
    const lines = out;
    [out, buffer] = before;
    return lines;
  };
  /** A container stays itself while its content changes, so only its node counts. */
  const makeRef = (el, container = false) => {
    items.push({ el, identity: container ? null : identityOf(el) });
    return id + "-" + items.length;
  };

  const visibleText = (el) => {
    const parts = [];
    const visit = (node) => {
      if (node.nodeType === 3) {
        const parent = parentOf(node);
        if (parent && textShown(node, look(parent))) parts.push(node.data);
      } else if (node.nodeType === 1 && !SKIP.test(node.localName) && !/^(input|select|textarea|button)$/.test(node.localName)) {
        if (look(node).none) return;
        if (!/^inline$/.test(look(node).style.display)) parts.push(" ");
        for (const child of childrenOf(node)) visit(child);
      }
    };
    visit(el);
    return clean(parts.join(""));
  };
  const SKIP = /^(script|style|noscript|template|head|title|meta|link|datalist|param|source|track|defs|symbol|metadata|desc)$/;
  const ACTION_ROLES = /^(button|link|tab|menuitem|menuitemcheckbox|menuitemradio|option|checkbox|radio|switch|combobox|textbox|slider|spinbutton|searchbox|treeitem)$/;
  const CONTROLS = "a[href],button,input,select,textarea,summary,[role],[tabindex],[onclick],[contenteditable]";

  const kindOf = (el, state) => {
    const tag = el.localName;
    if (tag === "input") {
      return el.type === "hidden" ? null
        : /^(submit|button|reset|image)$/.test(el.type) ? "button"
        : el.getAttribute("role") === "switch" ? "switch"
        : /^(checkbox|radio)$/.test(el.type) ? el.type
        : el.type === "range" ? "slider"
        : el.type === "file" ? "file picker"
        : "field";
    }
    if (tag === "textarea") return "field";
    if (tag === "select") return "choice";
    if (tag === "summary") return "button";
    if (el.isContentEditable && !parentOf(el)?.isContentEditable) return "field";
    const role = (el.getAttribute("role") ?? "").trim().split(/\s+/)[0];
    if (ACTION_ROLES.test(role)) return role === "textbox" || role === "searchbox" ? "field" : role;
    if (tag === "button") return "button";
    if (tag === "a" && hrefOf(el)) return "link";
    if (el === document.body || el === root || tag === "label") return null;
    const parent = parentOf(el);
    if (el.hasAttribute("onclick")) return "clickable";
    if (state.style.cursor === "pointer" && (!parent || look(parent).style.cursor !== "pointer")) return "clickable";
    // A focusable container is usually a scroll region or a dialog, not something to press.
    if (el.tabIndex >= 0 && el.hasAttribute("tabindex") && !el.querySelector(CONTROLS) && !/^(iframe|frame|video|audio|canvas|svg)$/.test(tag) &&
      !/^(auto|scroll)$/.test(state.style.overflowY) && el.textContent.length < LABEL_CHARS) return "clickable";
    return null;
  };

  const fieldText = (el) =>
    /^(input|textarea)$/.test(el.localName) ? el.value : el.isContentEditable ? el.innerText : el.getAttribute("aria-valuetext") ?? el.getAttribute("aria-valuenow") ?? "";
  const errorOf = (el) => {
    const flagged = /^(true|spelling|grammar)$/.test(el.getAttribute("aria-invalid") ?? "");
    let native = false;
    try { native = el.matches(":user-invalid"); } catch {}
    if (!flagged && !native) return "";
    const shownText = (name) => clean(byId(el, name).filter(isShown).map((other) => other.textContent).join(" "));
    return "error" + ((message) => (message ? ": " + message.slice(0, 200) : ""))(
      shownText("aria-errormessage") || (flagged ? shownText("aria-describedby") : "") || clean(el.validationMessage));
  };
  const statesOf = (el, kind, state) => {
    const states = [];
    const is = (name) => el.getAttribute("aria-" + name);
    if (kind === "field" || kind === "slider" || kind === "spinbutton" || (kind === "combobox" && el.localName === "input")) {
      const value = fieldText(el);
      if (isField(el) && /^(email|url|tel|number|date|time|datetime-local|month|week|color|search|password)$/.test(el.type ?? "")) states.push(clean(el.type));
      if (isSecretField(el)) states.push(value ? "filled, value hidden" : "empty");
      else if (value.trim()) states.push("value: \u0001" + clean(value.slice(0, VALUE_CHARS)) + "\u0002");
      else if (kind === "field") states.push("empty" + (el.placeholder ? ", hint: " + clean(el.placeholder).slice(0, 80) : ""));
      if (kind === "slider" && el.localName === "input") states.push((el.min || 0) + " to " + (el.max || 100));
    }
    if (kind === "file picker" && el.files.length) states.push("chosen: " + [...el.files].slice(0, 5).map((file) => clean(file.name)).join(", "));
    if (kind === "choice") {
      const options = [...el.options];
      const names = options.map((option) => clean(option.label));
      states.push("chosen: " + (options.filter((option) => option.selected).map((option) => clean(option.label)).join(", ") || "nothing"));
      states.push("options: " + names.slice(0, OPTIONS_SHOWN).join(", ") +
        (names.length > OPTIONS_SHOWN ? " and " + (names.length - OPTIONS_SHOWN) + " more" : ""));
    }
    if (/^(checkbox|radio|switch|menuitemcheckbox|menuitemradio)$/.test(kind)) {
      const native = el.localName === "input" ? el : null;
      states.push(native?.indeterminate || is("checked") === "mixed" ? "partly checked"
        : (native ? native.checked : is("checked") === "true") ? "checked" : "not checked");
    }
    if (is("selected") === "true") states.push("selected");
    if (is("current") && is("current") !== "false") states.push("current");
    if (is("pressed")) states.push(is("pressed") === "true" ? "pressed" : "not pressed");
    if (is("expanded")) states.push(is("expanded") === "true" ? "open" : "closed");
    else if (el.localName === "summary" && el.parentElement?.localName === "details") states.push(el.parentElement.open ? "open" : "closed");
    if (is("haspopup") && is("haspopup") !== "false") states.push("opens a " + (/^(dialog|listbox|tree|grid)$/.test(is("haspopup")) ? is("haspopup") : "menu"));
    if ((isField(el) && el.required) || is("required") === "true") states.push("required");
    if ((isField(el) && el.readOnly) || is("readonly") === "true") states.push("read only");
    if (el.matches(":disabled") || is("disabled") === "true" || state.inert) states.push("disabled");
    const error = errorOf(el);
    if (error) states.push(error);
    if (el === el.getRootNode().activeElement && !/^(iframe|frame)$/.test(el.localName)) states.push("focused");
    return states;
  };
  const revealedText = (el) => {
    const names = [...(revealed.get(el) ?? [])].flatMap((target) => {
      const controls = target.matches(CONTROLS) ? [target] : [...target.querySelectorAll(CONTROLS)];
      return (controls.length ? controls : [target]).map((each) => hintLabel(each) || clean(each.textContent) || clean(attr(each, "title")));
    }).filter(Boolean);
    const unique = [...new Set(names)];
    if (!unique.length) return "";
    return "hover shows: " + unique.slice(0, 8).map((name) => name.slice(0, 60)).join(", ") +
      (unique.length > 8 ? " and " + (unique.length - 8) + " more" : "");
  };
  const coveredAt = (el, state) => {
    // A link over two lines has a middle that belongs to neither.
    const first = el.getClientRects()[0];
    if (!first) return false;
    const { l, t, r, b } = cross(cross(rectOf(first), state.outer), viewport);
    if (r - l < 2 || b - t < 2) return false;
    const hit = deepHit((l + r) / 2, (t + b) / 2);
    if (!hit) return false;
    for (let node = hit; node; node = parentOf(node)) if (node === el) return false;
    for (let node = el; node; node = parentOf(node)) if (node === hit) return false;
    if (hit.closest("label")?.control === el || labelsOf(el).some((label) => label.contains(hit))) return false;
    // A bar that stays put uncovers what is under it as the page scrolls.
    for (let node = hit; node; node = parentOf(node)) {
      const { style, box: over } = look(node);
      if (/^(fixed|sticky)$/.test(style.position) && over.b - over.t < view.height / 2) return false;
    }
    return true;
  };
  const holds = (outer, inner) => {
    for (let node = inner; node; node = parentOf(node)) if (node === outer) return true;
    return false;
  };
  /** Whether something opaque is painted over text in view. A bar that stays put is not: it scrolls clear. */
  const buried = (holder, box) => {
    const { l, t, r, b } = cross(box, viewport);
    if (r - l < 2 || b - t < 2) return false;
    const hit = deepHit((l + r) / 2, (t + b) / 2);
    if (!hit || holds(hit, holder) || holds(holder, hit)) return false;
    let opaque = false;
    for (let node = hit; node && !holds(node, holder); node = parentOf(node)) {
      const { style, ownFill, opacity, box: over } = look(node);
      if (/^(fixed|sticky)$/.test(style.position) && over.b - over.t < view.height / 2) return false;
      if ((ownFill && opacity > 0.9) || /^(img|video|canvas)$/.test(node.localName)) opaque = true;
    }
    return opaque;
  };
  const place = (piece, own) => {
    if (behind) { notes.behind += 1; return; }
    if (own && !inRow) flush();
    if (inRow && buffer.length) buffer.push(" ");
    buffer.push(piece);
    if (own && !inRow) flush();
    else if (inRow) buffer.push(" ");
  };
  const handled = new Set();

  const listControl = (el, kind, state) => {
    if (behind) { notes.behind += 1; return; }
    const { box, style } = state;
    const own = kind !== "link" || !/^inline/.test(style.display);
    const holdsValue = /^(slider|spinbutton)$/.test(kind) || /^(field|choice|checkbox|radio|switch|slider|spinbutton|file picker)$/.test(kind) &&
      (/^(input|select|textarea)$/.test(el.localName) || el.isContentEditable) || (kind === "combobox" && el.localName === "input");
    const invisible = state.opacity <= 0.05;
    const index = items.length;
    const ref = makeRef(el);
    const states = statesOf(el, kind, state);
    const hint = hintLabel(el);
    let label = "";
    let lines = [];
    if (holdsValue) {
      label = clean([...labelsOf(el)].map(visibleText).join(" ")) || hint || clean(attr(el, "title")) || clean(el.placeholder) || clean(el.name);
    } else if (el.localName === "input") {
      label = clean(el.value) || clean(el.alt) || (el.type === "submit" ? "Submit" : el.type === "reset" ? "Reset" : "");
    } else if (invisible) {
      label = clean(el.textContent).slice(0, LABEL_CHARS);
    } else {
      const wasRow = inRow;
      inRow = 0;
      lines = capture(() => { pseudo(el, "::before"); for (const child of childrenOf(el)) walk(child); pseudo(el, "::after"); });
      inRow = wasRow;
    }
    if (lines.length) {
      const whole = lines.map((line) => line.text).join(" ");
      if (items.length > index + 1 || lines.some((line) => line.frame) || whole.length > LABEL_CHARS) {
        // Too much for a label: the contents follow as lines of their own, and nothing is dropped.
        const piece = { ref, kind: kind + (hint ? " " + hint.slice(0, LABEL_CHARS) : ""), label: "with:", states };
        if (inRow) {
          place(piece, true);
          buffer.push(" " + lines.map((line) => line.text).join(" / ") + " ");
        } else {
          flush();
          out.push({ text: block(piece) });
          for (const line of lines) out.push({ ...line, text: "  " + line.text });
        }
        return;
      }
      label = whole;
    }
    const bare = label.replace(/\((icon|image|drawing)[^)]*\)/g, "").trim();
    if (hint && !bare) label = hint + (label.includes("(image") ? " (image)" : " (icon)");
    else if (hint && !holdsValue && ![bare, hint].some((a, i, both) => both[1 - i].toLowerCase().includes(a.toLowerCase()))) states.push('labelled "' + hint.slice(0, 120) + '"');
    const title = clean(attr(el, "title"));
    if (title && !hint && !bare) label = title + (label ? " " + label : "");
    else if (title && !title.startsWith(bare) && !bare.includes(title) && title !== hint) states.push("tooltip: " + title.slice(0, 120));
    if (!holdsValue && !hint && !title && !bare && !/\((image|icon): /.test(label)) {
      // Text only screen readers get still names what an icon does.
      const named = clean(el.textContent) || clean([...el.querySelectorAll("[title], [aria-label]")].map((each) => hintLabel(each) || attr(each, "title"))[0]);
      if (named) label = named.slice(0, 120) + (label ? " " + label : " (icon)");
      else if (kind === "link" && !/^\s*(data|javascript|#)/i.test(hrefOf(el))) states.push("goes to " + clean(hrefOf(el)).slice(0, 80));
    }
    const hover = revealedText(el);
    if (hover) states.push(hover);
    if (invisible) states.push("not visible now, may show on hover");
    else if (coveredAt(el, state)) states.push("covered by something else");
    span(box);
    place({ ref, kind, label: label.slice(0, 600), states }, own);
  };

  const pseudo = (el, which) => {
    const state = look(el);
    if (mute || behind || !drawn(state)) return;
    const { content, display, fontSize, opacity, visibility, height } = getComputedStyle(el, which);
    if (!content.startsWith('"') || display === "none" || visibility !== "visible" || height === "0px" || parseFloat(fontSize) < 3 || opacity === "0") return;
    if (!hasArea(cross(state.box, state.outer))) return;
    const value = clean(content.replace(/^"((?:[^"\\]|\\.)*)".*$/, "$1").replace(/\\(.)/g, "$1"));
    if (/[\p{L}\p{N}*]/u.test(value)) buffer.push(/^inline$/.test(display) ? value : " " + value + " ");
  };

  const addText = (node, state) => {
    if (mute || !textShown(node, state)) {
      // Whitespace still separates words.
      if (!mute && !behind && buffer.length && !/\S/.test(node.data)) buffer.push(" ");
      return;
    }
    if (behind) { notes.behind += 1; return; }
    const box = textBox(node);
    span(box);
    let value = plain(node.data);
    if (/^(pre|pre-wrap|break-spaces|pre-line)$/.test(state.style.whiteSpace) || /preserve/.test(state.style.whiteSpaceCollapse)) {
      value = value.replace(/\r?\n/g, PRE_LINE).replace(/\t/g, PRE_SPACE + PRE_SPACE).replace(/ /g, PRE_SPACE);
    } else if (state.style.textTransform === "uppercase" && value.length < 200) {
      value = value.toUpperCase();
    }
    if (buried(parentOf(node), box)) value = " (covered by something else: " + value.trim() + ") ";
    const ink = state.style.webkitTextFillColor || state.style.color;
    if (alike(ink, state.background) && !/text/.test(state.style.backgroundClip)) {
      camouflaged.push({ box, ink, holder: parentOf(node) });
      buffer.push("\u0003" + (camouflaged.length - 1) + "\u0003" + value + "\u0004");
      return;
    }
    text(value);
  };
  // Text in the colour of its background is hidden, unless something else is painted beneath it.
  const camouflaged = [];
  const painted = [];

  const spans = new Map();
  const rowCells = (el) => {
    const isCell = (node) => /^(td|th)$/.test(node.localName) || /^(cell|gridcell|columnheader|rowheader)$/.test(node.getAttribute?.("role") ?? "");
    const cells = [...childrenOf(el)].filter((node) => node.nodeType === 1);
    return cells.length && cells.every((cell) => isCell(cell) || look(cell).none) && cells.some(isCell) && !el.querySelector("table, [role=table], [role=grid], iframe")
      ? cells : null;
  };
  const listRow = (el, cells) => {
    const state = look(el);
    const kind = kindOf(el, state);
    const table = el.closest("table");
    const carried = spans.get(table) ?? spans.set(table, []).get(table);
    const before = items.length;
    const hover = revealedText(el);
    const ref = (kind || hover) && isShown(el) && !behind ? makeRef(el) : "";
    const values = [];
    const carry = () => {
      while (carried[values.length]?.rows > 0) {
        carried[values.length].rows -= 1;
        values.push(carried[values.length].text);
      }
    };
    const wasRow = inRow;
    inRow = 1;
    let large = 0;
    for (const cell of cells) {
      if (look(cell).none) continue;
      carry();
      const lines = capture(() => walk(cell));
      const value = lines.map((line) => line.text).join(" / ");
      large = Math.max(large, lines.length > 12 ? Infinity : value.length);
      const rows = (cell.rowSpan ?? 1) - 1;
      for (let column = 0; column < Math.min(cell.colSpan || 1, 50); column += 1) {
        if (rows > 0) carried[values.length] = { rows, text: value };
        values.push(column ? "" : value);
      }
    }
    carry();
    inRow = wasRow;
    if (large > 1500) { items.length = before; return false; }
    flush();
    const states = kind ? statesOf(el, kind, state) : [];
    if (hover) states.push(hover);
    if (values.some(Boolean)) {
      const line = values.join(" | ") + (states.length ? " — " + states.join("; ") : "");
      if (inRow) buffer.push((ref ? "[" + ref + "] row " : "") + line + " ");
      else out.push({ text: (ref ? "[" + ref + "] row " : "") + line });
    }
    return true;
  };

  const ordered = new Map();
  const picture = (el, state) => {
    if (!isShown(el)) return;
    const { box } = state;
    const width = Math.round(box.r - box.l);
    const height = Math.round(box.b - box.t);
    const name = hintLabel(el) || clean(el.getAttribute("alt")) || clean(el.querySelector?.(":scope > title")?.textContent) || clean(el.getAttribute("title"));
    const large = width >= 100 && height >= 100;
    if (behind) return;
    if (large) span(box);
    const failed = el.localName === "img" && el.complete && el.naturalWidth === 0 && el.getAttribute("src") ? ", did not load" : "";
    if (name) return text(" (" + (width < 40 && height < 40 ? "icon" : "image") + ": " + name.slice(0, LABEL_CHARS) + failed + ") ");
    if (large) {
      notes.pictures += 1;
      const file = el.localName === "img" ? fileName(el.currentSrc || el.src) : "";
      return text(" (image without description" + (file ? ": " + file : "") + failed + ") ");
    }
    if (el.getAttribute("alt") === "" || width < 8 || height < 8) return;
    const icon = iconName(el) || (parentOf(el) ? iconName(parentOf(el)) : "") || (el.localName === "img" ? fileName(el.currentSrc || el.src) : "");
    text(" (icon" + (icon ? ": " + icon : "") + ") ");
  };

  const thing = (el, kind, label, state, states = []) => {
    if (behind) { notes.behind += 1; return null; }
    const ref = makeRef(el, kind !== "area");
    span(state.box);
    const piece = { ref, kind, label, states };
    flush();
    if (inRow) { buffer.push(piece); return ref; }
    out.push({ text: "[" + ref + "] " + kind + (label ? " " + label : "") + stateText(piece) });
    return ref;
  };
  const size = ({ box }) => Math.round(box.r - box.l) + "×" + Math.round(box.b - box.t);

  const walkChildren = (el) => {
    pseudo(el, "::before");
    for (const child of childrenOf(el)) walk(child, el);
    pseudo(el, "::after");
  };
  const walk = (node, parent) => {
    if (notes.cut) return;
    if ((nodes += 1) > MAX_NODES || (nodes % 200 === 0 && performance.now() - started > MAX_MS)) { notes.cut = true; return; }
    if (node.nodeType === 3) {
      const holder = parent ?? parentOf(node);
      if (holder) addText(node, look(holder));
      return;
    }
    if (node.nodeType !== 1 || handled.has(node)) return;
    const el = node;
    const tag = el.localName;
    if (SKIP.test(tag)) return;
    const state = look(el);
    if (state.none) return;
    if (blocked && behind && isLayer(el) && (front.has(el) || reached(el))) {
      behind = false;
      walk(el, parent);
      flush();
      behind = true;
      return;
    }
    const { style, box } = state;
    const drawing = /^(img|video|canvas|svg|picture)$/.test(tag);
    if (state.ownFill || drawing) painted.push({ el, box, fill: drawing ? "image" : state.ownFill });

    if (tag === "br") { if (!inRow) flush(); else buffer.push(" "); return; }
    if (tag === "iframe" || tag === "frame" || tag === "fencedframe") {
      if (!isShown(el) || !hasArea({ ...box, r: box.r - 8, b: box.b - 8 })) return;
      let host = "";
      try { host = new URL(el.src, location.href).host; } catch {}
      const name = hintLabel(el) || clean(attr(el, "title")) || clean(el.name).slice(0, 80);
      const ref = thing(el, "frame", (name ? '"' + name + '" ' : "") + size(state) + (host && host !== location.host ? " from " + host : ""), state);
      if (ref && !inRow) out.at(-1).frame = ref;
      return;
    }
    if (tag === "canvas") {
      if (!isShown(el) || box.r - box.l < 16) return;
      if (!behind) notes.canvases += 1;
      const name = hintLabel(el) || clean(attr(el, "title"));
      thing(el, "canvas", (name ? '"' + name + '" ' : "") + size(state) + " at " + Math.round(box.l) + "," + Math.round(box.t), state, ["what it draws is not in this list"]);
      return;
    }
    if (tag === "video" || tag === "audio") {
      if (isShown(el)) thing(el, tag, (hintLabel(el) || clean(attr(el, "title"))) + " " + size(state), state, [el.paused ? "paused" : "playing"]);
      return;
    }
    if (tag === "object" || tag === "embed") {
      if (!isShown(el)) return;
      if (!behind) notes.embeds += 1;
      thing(el, "embedded " + (clean(el.type) || "document"), (hintLabel(el) || clean(attr(el, "title"))) + " " + size(state), state, ["its content is not in this list"]);
      return;
    }

    if (tag === "label" && el.control && !handled.has(el.control)) {
      const control = el.control;
      const own = look(control);
      const seen = !own.none && isShown(control);
      if (seen) {
        mute += 1;
        walkChildren(el);
        mute -= 1;
        return;
      }
      if (isShown(el) && /^(checkbox|radio|file)$/.test(control.type)) {
        // The page draws its own box and hides the real one, so the label is what a person clicks.
        handled.add(control);
        if (behind) { notes.behind += 1; return; }
        const kind = kindOf(control, own);
        const label = visibleText(el) || hintLabel(control) || hintLabel(el) || clean(attr(el, "title"));
        span(box);
        const ref = makeRef(el);
        items.at(-1).control = control;
        place({ ref, kind, label, states: statesOf(control, kind, own) }, true);
        return;
      }
    }
    const labelled = tag === "input" && /^(checkbox|radio|file)$/.test(el.type) && !isShown(el) && labelsOf(el).some(isShown);
    if (labelled) return;

    const cells = tag === "tr" || el.getAttribute("role") === "row" ? rowCells(el) : null;
    if (cells && (isShown(el) || isEmpty(box)) && listRow(el, cells)) return;

    const kind = cells ? null : kindOf(el, state);
    if (kind && (kind !== "clickable" || !mute)) {
      const pressable = state.visible && !isEmpty(box) && style.pointerEvents !== "none" && hasArea(cross(box, state.outer));
      if (isShown(el) || (state.opacity <= 0.05 && pressable && !parentsListed(el))) { listControl(el, kind, state); return; }
      if (/^(input|select|textarea)$/.test(tag)) return;
    }
    if (tag === "img" || (el.getAttribute("role") === "img" && tag !== "svg")) {
      picture(el, state);
      if (tag === "img" && el.useMap && !behind) {
        for (const area of document.querySelectorAll('map[name="' + CSS.escape(el.useMap.slice(1)) + '"] area[href]'))
          place({ ref: makeRef(area), kind: "link", label: clean(area.alt || area.title), states: ["part of the image"] }, true);
      }
      return;
    }
    if (tag === "svg") {
      const hasText = [...el.querySelectorAll("text")].some((each) => /\S/.test(each.textContent));
      if (!hasText && !el.querySelector("a, foreignObject, [role=button], [tabindex], [onclick]")) { picture(el, state); return; }
      if (!isShown(el)) return;
      flush();
      const name = hintLabel(el) || clean(el.querySelector(":scope > title")?.textContent);
      if (!behind) notes.pictures += 1;
      const lines = capture(() => walkChildren(el));
      if (lines.length && !behind) out.push({ text: "Drawing" + (name ? ' "' + name + '"' : "") + ": " + lines.map((line) => line.text).join("; ") });
      return;
    }
    if (tag === "text" && el.namespaceURI === "http://www.w3.org/2000/svg") { flush(); walkChildren(el); flush(); return; }

    if (revealed.has(el)) {
      // Hovering a control inside hovers this too, and the control already has a ref.
      const inner = [...el.querySelectorAll(CONTROLS)].find((each) => isShown(each) && kindOf(each, look(each)));
      if (inner && !revealed.has(inner)) {
        revealed.set(inner, revealed.get(el));
        revealed.delete(el);
      }
    }
    const inlineBox = /^inline|^contents$|^ruby/.test(style.display);
    const separated = inlineBox && (style.display !== "inline" && style.display !== "contents" || parseFloat(style.marginLeft) > 2 || parseFloat(style.paddingLeft) > 2);
    if (!inlineBox && !inRow) flush();
    else if ((separated || !inlineBox) && buffer.length) buffer.push(" ");

    const role = el.getAttribute("role") ?? "";
    if ((/^(dialog|alertdialog)$/.test(role) || (tag === "dialog" && el.open)) && isShown(el) && !behind && !inRow)
      out.push({ text: "Dialog" + ((name) => (name ? ' "' + name + '"' : ""))(hintLabel(el)) + (blocked ? ", open over the page" : "") });

    const tall = /^(auto|scroll)$/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 40;
    const wide = /^(auto|scroll)$/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 40;
    const scrolls = (tall || wide) && el !== root && el !== document.body && !inRow && !behind && !mute && el.clientHeight > 30 && isShown(el);
    let line;
    if (scrolls) {
      const name = hintLabel(el);
      thing(el, "scroll area", name ? '"' + name + '"' : "", state, [
        tall ? "shows " + Math.round(el.scrollTop) + " to " + Math.round(el.scrollTop + el.clientHeight) + " of " + el.scrollHeight + " px" : "scrolls sideways"]);
      line = out.at(-1);
      scrollers.push({ el, spans: [] });
    }
    const list = parentOf(el);
    if (tag === "li" && list?.localName === "ol" && style.listStyleType !== "none" && isShown(el) && !behind && !mute) {
      const number = el.hasAttribute("value") ? el.value : (ordered.get(list) ?? list.start - 1) + 1;
      ordered.set(list, number);
      buffer.push(number + ". ");
    }
    const before = nodes;
    const quiet = tag.includes("-") && !el.shadowRoot && isShown(el) && box.r - box.l >= 24 && box.b - box.t >= 16;
    const linesBefore = out.length;
    const piecesBefore = buffer.length;
    walkChildren(el);
    if (quiet && !mute && !behind && out.length === linesBefore && buffer.slice(piecesBefore).every((piece) => piece === " ") && nodes - before < 3) {
      notes.closed += 1;
      thing(el, "part", "<" + tag + "> " + size(state), state, ["its content cannot be read"]);
    }
    if (/^(i|span|em)$/.test(tag) && !el.childNodes.length && !mute && !behind && isShown(el)) {
      const icon = iconName(el);
      if (icon) buffer.push(" (icon: " + icon + ") ");
    }
    const hover = !behind && !mute ? revealedText(el) : "";
    if (scrolls) {
      flush();
      const { spans: seen } = scrollers.pop();
      const total = Number(el.getAttribute("aria-rowcount") ?? -1);
      const part = tall && gapIn(seen, box.t - el.scrollTop, box.t - el.scrollTop + el.scrollHeight) > Math.max(200, el.clientHeight * 0.75);
      if (part || total > el.querySelectorAll("tr, [role=row]").length) {
        line.text += "; holds only what is near the shown part, scroll it for more";
        notes.gap = true;
      }
    }
    if (inlineBox) {
      if (separated) buffer.push(" ");
      if (hover) buffer.push({ ref: makeRef(el), kind: "area", label: "here", states: [hover] });
      return;
    }
    if (inRow) { buffer.push(" "); if (hover) buffer.push({ ref: makeRef(el), kind: "area", label: "here", states: [hover] }); return; }
    const level = /^h[1-6]$/.test(tag) ? Number(tag[1]) : role === "heading" ? Math.min(6, Number(el.getAttribute("aria-level")) || 2) : 0;
    flush(level ? "#".repeat(level) + " " : "");
    if (hover) thing(el, "area", clean(visibleText(el)).slice(0, 80), state, [hover]);
  };
  const parentsListed = (el) => { for (let node = parentOf(el); node; node = parentOf(node)) if (revealed.has(node)) return true; return false; };
  const gapIn = (seen, from, to) => {
    let end = from;
    let gap = 0;
    for (const [top, bottom] of [...seen].sort((a, b) => a[0] - b[0])) {
      gap = Math.max(gap, top - end);
      end = Math.max(end, bottom);
    }
    return Math.max(gap, to - end);
  };

  if (document.body) walk(document.body, root); else walk(root, null);
  flush();
  if (gapIn(scrollers[0].spans, -scrollY, root.scrollHeight - scrollY) > view.height * 1.5) notes.gap = true;

  const isBacked = ({ box, ink, holder }) => {
    // Buttons often paint their colour with a pseudo-element, behind their own text.
    for (let node = holder; node && !look(node).ownFill; node = parentOf(node)) {
      for (const which of ["::before", "::after"]) {
        const { content, backgroundColor, backgroundImage } = getComputedStyle(node, which);
        if (content !== "none" && (backgroundImage !== "none" || (alphaOf(backgroundColor) > 0.5 && !alike(backgroundColor, ink)))) return true;
      }
    }
    return painted.some((paint) =>
      !alike(paint.fill, ink) && paint.box.l <= box.l + 1 && paint.box.t <= box.t + 1 && paint.box.r >= box.r - 1 && paint.box.b >= box.b - 1 &&
      !holds(paint.el, holder));
  };
  const reveal = (value) => value.replace(/\u0003(\d+)\u0003([^\u0004]*)\u0004/g, (_, index, inner) => {
    return isBacked(camouflaged[Number(index)]) ? inner : "(hidden, same colour as its background: " + inner.trim() + ")";
  });
  const MANY_PICTURES = /(?:\(image without description[^)]*\)\s*){3,}/g;
  const gathered = (value) => value.replace(MANY_PICTURES, (all) => "(" + (all.split("(image").length - 1) + " images without description) ");
  const lines = out.map((line) => ({ ...line, text: gathered(reveal(line.text)).trimEnd() }));
  store.id = id;
  store.items = items;
  const page = document.scrollingElement ?? root;
  return {
    title: squash(document.querySelector("head > title")?.textContent),
    url: location.href,
    loading: document.readyState !== "complete",
    lines,
    secrets: secretValues(),
    firstInView: Math.max(0, firstInView),
    notes: { ...notes, blocked: blocked && notes.behind > 0 },
    viewport: { width: view.width, height: view.height, scrollY: Math.round(scrollY), pageHeight: page.scrollHeight },
  };
};
`;

/** Shared with the masking of the full text, so a value is hidden in both or in neither. */
export const SECRET_VALUES_SCRIPT = String.raw`
const SECRET_AUTOCOMPLETE = /\b(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp(-month|-year)?)\b/;
const SECRET_NAME = /(^|[^a-z])(password|passwd|passphrase|passcode|secret|api[-_ ]?key|access[-_ ]?token|private[-_ ]?key|cvv|cvc|otp)([^a-z]|$)/i;
const isSecretField = (el) => {
  const dots = getComputedStyle(el).getPropertyValue("-webkit-text-security");
  if (el.type === "password" || (dots !== "none" && dots !== "")) return true;
  if (el.localName !== "input" && el.localName !== "textarea") return false;
  if (/^(button|submit|reset|checkbox|radio|image|range|color|file|hidden)$/.test(el.type)) return false;
  return SECRET_AUTOCOMPLETE.test(el.autocomplete ?? "") ||
    [el.name, el.id, el.getAttribute("aria-label")].some((name) => SECRET_NAME.test((name ?? "").replace(/([a-z])([A-Z])/g, "$1-$2")));
};
/** Every value of a secret field, in open shadow roots too, as page text and as the tree show it. */
const secretValues = () => {
  const values = [];
  const visit = (root) => {
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) visit(element.shadowRoot);
      const field = element.localName === "input" || element.localName === "textarea";
      if (!field && !element.isContentEditable) continue;
      if (!isSecretField(element)) continue;
      for (const value of field ? [element.value, element.defaultValue] : [element.textContent ?? ""])
        values.push(value, value.replace(/[\u200b\u00ad]/g, "").trim().replace(/\s+/g, " "));
    }
  };
  visit(document);
  return [...new Set(values.filter((value) => value.trim()))];
};
`;

const engine = (body: string) => ({ content: `(() => {${body}})()` });

export const PAGE_LIST_ENGINES = {
  "concordia-list": engine(`${STORE_SCRIPT}${SECRET_VALUES_SCRIPT}${LIST_SCRIPT}
    const answer = (id) => answerWith(id === "secrets" ? secretValues() : listPage(id));
    return { query: (_root, id) => answer(id), queryAll: (_root, id) => [answer(id)] };`),
  "concordia-ref": engine(`${STORE_SCRIPT}
    return { query: (_root, ref) => refElements(ref)[0] ?? null, queryAll: (_root, ref) => refElements(ref) };`),
  "concordia-guard": engine(`${STORE_SCRIPT}
    const answer = (ref) => answerWith(ref === "verdict" ? guardVerdict() : guardClick(ref) ?? null);
    return { query: (_root, ref) => answer(ref), queryAll: (_root, ref) => [answer(ref)] };`),
} as const;
