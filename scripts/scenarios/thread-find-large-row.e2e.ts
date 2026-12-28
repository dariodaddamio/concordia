import { expect } from "e2e";

import { test, WEB } from "./concordia.ts";

test(
  "Find highlights a row with 200,000 matches",
  WEB,
  async ({ concordia, app, screen, browser }) => {
    const project = await concordia.project("find-proof");
    await concordia.thread({ project, title: "Large row proof", messages: ["go"] });
    await concordia.open();
    const thread = screen.getByRole("button", /^Large row proof,/);
    await expect(thread).toBeVisible({ timeout: 120_000 });
    await thread.tap();
    await expect(concordia.reply("first fixture turn complete", { exact: false })).toBeVisible();
    await browser.keyboard.press("Control+f");
    const find = screen.getByRole("searchbox", "Find in chat");
    await expect(find).toBeVisible();
    // A DOM fixture reaches the real highlight effect without a giant replay recording.
    await browser.evaluate(`(() => {
    const scope = [...document.querySelectorAll("[data-thread-find-text]")].find((element) =>
      element.textContent.includes("first fixture turn complete"),
    );
    if (!scope) throw new Error("The replayed response is not mounted");
    scope.textContent = "e x".repeat(200_000);
    // Find paints only what is within a screen of the viewport, so the letters are tiny.
    Object.assign(scope.style, {
      maxHeight: "180px",
      overflow: "hidden",
      fontSize: "1px",
      lineHeight: "1px",
    });
    return true;
  })()`);
    await find.fill("e");
    try {
      await expect
        .poll(() =>
          browser.evaluate<number>(
            `(CSS.highlights.get("concordia-thread-find")?.size ?? 0) +
         (CSS.highlights.get("concordia-thread-find-active")?.size ?? 0)`,
          ),
        )
        .toBe(200_000);
    } finally {
      await app.screenshot("large-row-find");
    }
  },
);
