import { expect, it } from "vite-plus/test";

import { providerAuthWindowId, startProviderAuthWindow } from "./providerAuthWindow";

/** A tab: its session storage outlives the pages it shows, and a duplicate starts with a copy. */
function openTab(copied: ReadonlyMap<string, string> = new Map()) {
  const stored = new Map(copied);
  let page = new EventTarget();
  const load = () => {
    page = Object.assign(new EventTarget(), {
      sessionStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      },
    });
    startProviderAuthWindow(page as unknown as Window);
    return providerAuthWindowId();
  };
  return {
    load,
    hide: () => page.dispatchEvent(new Event("pagehide")),
    restore: () => page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })),
    duplicate: () => openTab(stored),
  };
}

it("keeps a window's sign-in id over a reload and never gives it to a copy of the tab", () => {
  const tab = openTab();
  const id = tab.load();
  expect(tab.duplicate().load()).not.toBe(id);

  tab.hide();
  expect(tab.load()).toBe(id);
  expect(tab.duplicate().load()).not.toBe(id);

  const other = openTab();
  const otherId = other.load();
  other.hide();
  other.restore();
  expect(other.duplicate().load()).not.toBe(otherId);
});
