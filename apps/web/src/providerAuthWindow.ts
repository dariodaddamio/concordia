import { randomUUID } from "./lib/utils";

const RELOAD_KEY = "concordia:provider-auth-window";

let windowId: string | undefined;

/** Owns the provider sign-ins that this window starts. */
export const providerAuthWindowId = () => (windowId ??= randomUUID());

/**
 * Takes the id back after a reload. It is in session storage only from the moment a page goes away
 * until the next page of the tab reads it, so a duplicated tab, which copies session storage, gets
 * an id of its own.
 */
export function startProviderAuthWindow(page: Window): void {
  const take = () => {
    try {
      const kept = page.sessionStorage.getItem(RELOAD_KEY);
      page.sessionStorage.removeItem(RELOAD_KEY);
      return kept ?? undefined;
    } catch {
      return undefined;
    }
  };
  const id = take() ?? randomUUID();
  windowId = id;
  page.addEventListener("pagehide", () => {
    try {
      page.sessionStorage.setItem(RELOAD_KEY, id);
    } catch {
      // Without storage, a reloaded page is a new window and the old sign-in ends by itself.
    }
  });
  // Back from the page cache: this window goes on, so no other may take its id.
  page.addEventListener("pageshow", (event) => {
    if (event.persisted) take();
  });
}
