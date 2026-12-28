import JSZip from "jszip";
import { expect, it } from "vite-plus/test";

import { storedZip } from "./storedZip";

it("makes an archive that other programs read back whole", async () => {
  const picture = Uint8Array.from({ length: 70_000 }, (_, index) => (index * 31) % 256);
  const blob = storedZip(
    [
      { name: "feedback.md", data: new TextEncoder().encode("Größe ✓") },
      { name: "picture-1.png", data: picture },
    ],
    new Date(2026, 11, 27, 13, 5, 10),
  );
  const archive = await JSZip.loadAsync(await blob.arrayBuffer(), { checkCRC32: true });
  expect(await archive.file("feedback.md")!.async("string")).toBe("Größe ✓");
  expect(await archive.file("picture-1.png")!.async("uint8array")).toEqual(picture);
});
