import { EnvironmentId, type ProjectReadFileResult } from "@concordia/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

const projectFile = vi.hoisted(async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    query: Atom.make<AsyncResult.AsyncResult<ProjectReadFileResult, never>>(AsyncResult.initial()),
    legacyQuery: Atom.make<AsyncResult.AsyncResult<ProjectReadFileResult, never>>(
      AsyncResult.initial(),
    ),
  };
});

vi.mock("~/state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  const { query, legacyQuery } = await projectFile;
  const optimistic = Atom.make<{ data: ProjectReadFileResult } | null>(null);
  return {
    projectEnvironment: {
      readFile: ({ input }: { input: { relativePath: string } }) =>
        input.relativePath === "t3.json" ? legacyQuery : query,
      optimisticFile: () => optimistic,
    },
  };
});

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { peekConcordiaProjectFile, readConcordiaProjectFile } from "./concordiaProjectFileDefaults";

const environmentId = EnvironmentId.make("environment-1");

function configJson(contents: string): ProjectReadFileResult {
  return {
    relativePath: "concordia.json",
    contents,
    byteLength: contents.length,
    truncated: false,
  };
}

describe("peekConcordiaProjectFile", () => {
  it.each([
    [
      "after a read",
      AsyncResult.success(configJson('{"defaultThreadEnvMode":"local"}')),
      { defaultThreadEnvMode: "local" },
    ],
    [
      "while a refresh is in flight",
      AsyncResult.waiting(AsyncResult.success(configJson('{"defaultThreadEnvMode":"local"}'))),
      undefined,
    ],
  ])("returns the cached file %s", async (_, result, expected) => {
    appAtomRegistry.set((await projectFile).query, result);
    expect(peekConcordiaProjectFile(environmentId, "/repo")).toEqual(expected);
  });
});

describe("a project from an older version", () => {
  const missing = { ...configJson(""), exists: false };
  const legacy = AsyncResult.success(configJson('{"defaultThreadEnvMode":"local"}'));

  it("uses its t3.json until it has a concordia.json", async () => {
    const { query, legacyQuery } = await projectFile;
    appAtomRegistry.set(legacyQuery, legacy);
    appAtomRegistry.set(query, AsyncResult.success(missing));
    expect(peekConcordiaProjectFile(environmentId, "/repo")).toEqual({
      defaultThreadEnvMode: "local",
    });
    appAtomRegistry.set(query, AsyncResult.success(configJson("{}")));
    expect(peekConcordiaProjectFile(environmentId, "/repo")).toEqual({});
  });
});

describe("readConcordiaProjectFile", () => {
  const cached = configJson('{"defaultThreadEnvMode":"worktree"}');

  it.each([
    [
      "takes a refresh that finds no file",
      AsyncResult.success({ ...cached, contents: "", exists: false }),
      null,
    ],
    [
      "keeps the last file when a refresh fails",
      AsyncResult.failure<ProjectReadFileResult, never>(Cause.die("read failed"), {
        previousSuccess: Option.some(AsyncResult.success(cached)),
      }),
      { defaultThreadEnvMode: "worktree" },
    ],
  ])("%s", async (_, settled, expected) => {
    const { query, legacyQuery } = await projectFile;
    appAtomRegistry.set(
      legacyQuery,
      AsyncResult.success({ ...cached, contents: "", exists: false }),
    );
    appAtomRegistry.set(query, AsyncResult.waiting(AsyncResult.success(cached)));
    const read = readConcordiaProjectFile(environmentId, "/repo");
    appAtomRegistry.set(query, settled);
    await expect(read).resolves.toEqual(expected);
  });
});
