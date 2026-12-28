import * as NodeModule from "node:module";

import { GitHubProvider } from "electron-updater/out/providers/GitHubProvider.js";
import { describe, expect, it } from "vite-plus/test";

type ProviderArgs = ConstructorParameters<typeof GitHubProvider>;

// electron-updater's own dependencies, which apps/desktop does not declare.
const requireFromUpdater = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("electron-updater"),
);
const semver = requireFromUpdater("semver") as {
  parse: (version: string) => ProviderArgs[1]["currentVersion"];
};
const { HttpError } = requireFromUpdater("builder-util-runtime") as {
  HttpError: new (statusCode: number, message?: string) => Error;
};

const REPO = "/dariodaddamio/concordia";

/** The version Early is offered when GitHub's feed names these tags, and which of them are published. */
const earlyOffer = async (
  feedTags: ReadonlyArray<string>,
  published: ReadonlyArray<string>,
  manifestError: Error = new HttpError(404, "Not Found"),
) => {
  const request = async ({ path = "" }: { readonly path?: string | null }) => {
    if (path === `${REPO}/releases.atom`) {
      const entries = feedTags.map(
        (tag) =>
          `<entry><link rel="alternate" href="https://github.com${REPO}/releases/tag/${tag}"/><title>${tag}</title><content>${tag} notes</content></entry>`,
      );
      return `<feed xmlns="http://www.w3.org/2005/Atom">${entries.join("")}</feed>`;
    }
    const tag = /\/releases\/download\/([^/]+)\/latest\.yml$/.exec(path ?? "")?.[1];
    if (tag === undefined || !published.includes(tag)) throw manifestError;
    return `version: ${tag.slice(1)}\npath: Concordia.exe\nsha512: abc\n`;
  };
  const provider = new GitHubProvider(
    { provider: "github", owner: "dariodaddamio", repo: "concordia", channel: "latest" },
    // Only the four fields the provider reads; a real AppUpdater needs Electron.
    {
      allowPrerelease: true,
      channel: "latest",
      currentVersion: semver.parse("0.2.0"),
      fullChangelog: true,
    } as ProviderArgs[1],
    {
      isUseMultipleRangeRequest: false,
      platform: "win32",
      executor: { request },
    } as ProviderArgs[2],
  );
  return (await provider.getLatestVersion()).version;
};

describe("GitHubProvider with pre-releases", () => {
  it.each([
    ["a fix for Stable came out later", ["v0.2.1", "v0.3.0-alpha.2", "v0.2.0"], "0.3.0-alpha.2"],
    ["the finished version is out", ["v0.3.0-alpha.2", "v0.3.0"], "0.3.0"],
    ["the tenth try follows the ninth", ["v0.3.0-alpha.9", "v0.3.0-alpha.10"], "0.3.0-alpha.10"],
  ])("offers the newest version when %s", async (_case, tags, newest) => {
    expect(await earlyOffer(tags, tags)).toBe(newest);
  });

  it("passes over the tag of a release that is still a draft", async () => {
    const published = ["v0.3.0-alpha.1", "v0.2.0"];
    expect(await earlyOffer(["v0.3.0-alpha.2", ...published], published)).toBe("0.3.0-alpha.1");
  });

  it("reports a failed request instead of offering an older version", async () => {
    const timeout = new Error("net::ERR_TIMED_OUT");
    await expect(earlyOffer(["v0.3.0", "v0.2.1"], ["v0.2.1"], timeout)).rejects.toBe(timeout);
  });
});
