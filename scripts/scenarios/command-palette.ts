import type { Browser } from "@e2e-dev/web";

const OPEN_PALETTE = '[data-slot="command-dialog-popup"][data-open]';

/** Closes the palette from a view inside it: Escape there goes back one view at a time. */
export async function dismissPalette(browser: Browser) {
  for (let views = 0; views < 5; views += 1) {
    await browser.keyboard.press("Escape");
    if ((await browser.locator(OPEN_PALETTE).count()) === 0) return;
  }
  throw new Error("The command palette did not close");
}
