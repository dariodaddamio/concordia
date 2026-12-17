(function (origin) {
    if (location.origin !== origin || !document.body || window !== window.top) return false;
    globalThis.concordiaStopPointing?.();
    delete globalThis.concordiaPoint;
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none";
    const shadow = host.attachShadow({ mode: "closed" });
    const outline = document.createElement("div");
    outline.style.cssText = "position:absolute;outline:2px solid #1564df;box-shadow:0 0 0 4px white;display:none";
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    status.style.cssText = "position:absolute;padding:8px;background:#fff;color:#191919;font:14px system-ui;border:1px solid #191919;transform-origin:top right";
    status.textContent = "Concordia: click an element, or Tab and Alt+Enter. Esc cancels.";
    shadow.append(outline, status);
    document.documentElement.append(host);

    const selectable = element => element && element !== host &&
        element !== document.body && element !== document.documentElement;
    const hit = event => document.elementFromPoint(event.clientX, event.clientY);
    function show(element) {
        if (!selectable(element)) {
            outline.style.display = "none";
            return;
        }
        const box = element.getBoundingClientRect();
        outline.style.display = "block";
        outline.style.left = box.left + "px";
        outline.style.top = box.top + "px";
        outline.style.width = box.width + "px";
        outline.style.height = box.height + "px";
    }
    function selector(element) {
        const parts = [];
        for (let node = element; node && parts.length < 48; node = node.parentElement) {
            if (node.id && node.id.length <= 192) {
                const id = "#" + CSS.escape(node.id);
                if (document.querySelectorAll(id).length === 1) {
                    parts.unshift(id);
                    return parts.join(" > ");
                }
            }
            let index = 1;
            for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
                index++;
            }
            parts.unshift(":nth-child(" + index + ")");
            if (node === document.documentElement) return ":root" + parts.slice(1).map(p => " > " + p).join("");
        }
        return "";
    }
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    const viewport = window.visualViewport;
    function positionStatus() {
        const { offsetLeft, offsetTop, width, scale } = viewport;
        status.style.right = (host.clientWidth - offsetLeft - width + 8 / scale) + "px";
        status.style.top = (offsetTop + 8 / scale) + "px";
        status.style.maxWidth = Math.max(0, width * scale - 34) + "px";
        status.style.transform = "scale(" + 1 / scale + ")";
    }
    positionStatus();
    viewport.addEventListener("resize", positionStatus, options);
    viewport.addEventListener("scroll", positionStatus, options);
    function stop() {
        listening.abort();
        host.remove();
        delete globalThis.concordiaStopPointing;
    }
    globalThis.concordiaStopPointing = stop;
    function pick(element) {
        if (!selectable(element)) {
            status.textContent = "Select a visible element. Esc cancels.";
            return;
        }
        const box = element.getBoundingClientRect();
        const left = Math.max(0, box.left - viewport.offsetLeft);
        const top = Math.max(0, box.top - viewport.offsetTop);
        const width = Math.min(viewport.width, box.right - viewport.offsetLeft) - left;
        const height = Math.min(viewport.height, box.bottom - viewport.offsetTop) - top;
        const path = selector(element);
        if (width < 1 || height < 1 || !path || path.length > 2048) {
            status.textContent = "This element could not be captured. Select another element.";
            return;
        }
        globalThis.concordiaPoint = {
            url: location.href, selector: path, x: left, y: top, width, height,
            pixel_ratio: devicePixelRatio * viewport.scale
        };
        stop();
    }
    function consume(event) {
        event.preventDefault();
        event.stopImmediatePropagation();
    }
    window.addEventListener("pointermove", event => show(hit(event)), options);
    window.addEventListener("focusin", event => show(event.target), options);
    window.addEventListener("scroll", () => show(null), options);
    window.addEventListener("pointerdown", event => {
        if (event.button === 0) consume(event);
    }, options);
    window.addEventListener("click", event => {
        if (!event.isTrusted || event.button !== 0) return;
        consume(event);
        pick(hit(event));
    }, options);
    window.addEventListener("keydown", event => {
        if (!event.isTrusted) return;
        if (event.key === "Escape") {
            consume(event);
            globalThis.concordiaPoint = { cancelled: true };
            stop();
        } else if (event.key === "Enter" && event.altKey) {
            consume(event);
            pick(document.activeElement);
        }
    }, options);
    return true;
})
