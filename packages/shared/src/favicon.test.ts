import { expect, it } from "@effect/vitest";

import { toolActivityFaviconUrl } from "./favicon.ts";

it("uses an icon that came with the page and asks no server for one", () => {
  const light = "data:image/png;base64,AAAA";
  const dark = "data:image/png;base64,BBBB";
  expect(toolActivityFaviconUrl({ faviconUrl: light, faviconUrlDark: dark }, "dark")).toBe(dark);
  expect(toolActivityFaviconUrl({ faviconUrl: light }, "dark")).toBe(light);
  expect(toolActivityFaviconUrl({ faviconUrl: "https://example.com/icon.png" }, "light")).toBe(
    null,
  );
  expect(toolActivityFaviconUrl({}, "light")).toBe(null);
});
