import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { pickFile } from "./file-picker.ts";
import { runPromise, test, WEB } from "./concordia.ts";

async function diskImage() {
  return runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const fixture = yield* path.fromFileUrl(
        new URL(
          "../../apps/web/test/fixtures/disk-images/unreadable-first-catalog.dmg",
          import.meta.url,
        ),
      );
      return Buffer.from(yield* fs.readFile(fixture));
    }),
  );
}

test(
  "A disk image preview still opens a readable volume after an unreadable catalog",
  WEB,
  async ({ concordia, app, browser, screen }) => {
    await concordia.project("demo", { "installer.dmg": await diskImage() });
    await concordia.open();
    await screen.getByRole("button", "New chat in demo", { exact: true }).tap();
    await browser.keyboard.press("Control+p");
    await pickFile(screen, "installer.dmg");
    const result = screen.getByText(/^(Demo\.app|This disk image is damaged\.)$/);
    await result.waitFor({ timeout: 120_000 });
    try {
      expect(await result.textContent()).toBe("Demo.app");
    } finally {
      await app.screenshot("disk-image-with-unreadable-first-catalog");
    }
  },
);
