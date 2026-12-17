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
    let statusAtBottom = false;
    function show(element) {
        if (!selectable(element)) {
            outline.style.display = "none";
            return;
        }
        const box = element.getBoundingClientRect();
        statusAtBottom = box.top + box.height / 2 < viewport.offsetTop + viewport.height / 2;
        positionStatus();
        outline.style.display = "block";
        outline.style.left = box.left + "px";
        outline.style.top = box.top + "px";
        outline.style.width = box.width + "px";
        outline.style.height = box.height + "px";
    }
    function selector(element) {
        const parts = [];
        let length = 0;
        for (let node = element; node; node = node.parentElement) {
            if (node === document.documentElement) return [":root", ...parts.reverse()].join(" > ");
            if (node.id && node.id.length <= 192) {
                const id = "#" + CSS.escape(node.id);
                if (document.querySelectorAll(id).length === 1) {
                    return [id, ...parts.reverse()].join(" > ");
                }
            }
            let index = 1;
            for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
                index++;
            }
            const part = ":nth-child(" + index + ")";
            length += part.length + 3;
            if (length >= 2048) return "";
            parts.push(part);
        }
        return "";
    }
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    const viewport = window.visualViewport;
    function positionStatus() {
        const { offsetLeft, offsetTop, width, height, scale } = viewport;
        status.style.right = (host.clientWidth - offsetLeft - width + 8 / scale) + "px";
        status.style.top = statusAtBottom ? "auto" : (offsetTop + 8 / scale) + "px";
        status.style.bottom = statusAtBottom ?
            (host.clientHeight - offsetTop - height + 8 / scale) + "px" : "auto";
        status.style.maxWidth = Math.max(0, width * scale - 34) + "px";
        status.style.transformOrigin = statusAtBottom ? "bottom right" : "top right";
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
        if (width < 1 || height < 1 || !path || new TextEncoder().encode(path).length > 2048) {
            status.textContent = "This element could not be captured. Select another element, or press Esc.";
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
    for (const type of ["pointerdown", "pointerup"]) {
        window.addEventListener(type, event => {
            if (event.isTrusted && event.button === 0) consume(event);
        }, options);
    }
    window.addEventListener("click", event => {
        if (!event.isTrusted || event.button !== 0) return;
        consume(event);
        if (event.detail > 0) pick(hit(event));
    }, options);
    window.addEventListener("keydown", event => {
        if (!event.isTrusted) return;
        if (event.key === "Escape") {
            consume(event);
            globalThis.concordiaPoint = { cancelled: true };
            stop();
        } else if (event.key === "Enter" || event.key === " ") {
            consume(event);
            if (event.key === "Enter" && event.altKey && !event.repeat) {
                pick(document.activeElement);
            }
        }
    }, options);
    window.addEventListener("keyup", event => {
        if (event.isTrusted && (event.key === "Enter" || event.key === " ")) consume(event);
    }, options);
    show(document.activeElement);
    return true;
})
