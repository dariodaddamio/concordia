import { expect, it } from "vite-plus/test";

import { nameMentionedOptions } from "./composerOptionMentions.ts";

const options = [
  { label: "Our own server" },
  { label: "Storage (with a cache)" },
  { label: "Like @Option 1 (“first”), but later" },
];

it.each([
  [
    "@Option 2 but also keep a backup",
    "@Option 2 (“Storage (with a cache)”) but also keep a backup",
  ],
  [
    "Not @option 1, @Option 2!",
    "Not @option 1 (“Our own server”), @Option 2 (“Storage (with a cache)”)!",
  ],
  ["@Option 4 and @Option 12 and me@Option 1", "@Option 4 and @Option 12 and me@Option 1"],
  [
    "@Option 3 or @Option 1",
    "@Option 3 (“Like @Option 1 (“first”), but later”) or @Option 1 (“Our own server”)",
  ],
])("names each option the agent reads about in %s", (typed, sent) => {
  expect(nameMentionedOptions(typed, options)).toBe(sent);
  expect(nameMentionedOptions(sent, options)).toBe(sent);
});
