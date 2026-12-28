import * as NodeServices from "@effect/platform-node/NodeServices";
import { type OrchestrationProjectShell, ProjectId } from "@concordia/contracts";
import * as HostProcess from "@concordia/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ResourceMonitorBinary from "../resourceTelemetry/ResourceMonitorBinary.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WindowsFileSearch from "./WindowsFileSearch.ts";

const shop = ProjectId.make("shop");
const blog = ProjectId.make("blog");

/** Stands in for Windows behind the monitor program: a folder with a rule above it is left out. */
const setup = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* ServerSettings.ServerSettingsService;
  const state = {
    rules: new Set<string>(),
    answers: "windows" as "windows" | "off" | "refuses" | "old program",
    projects: new Map([
      [shop, path.join(config.baseDir, "shop")],
      [blog, path.join(config.baseDir, "blog")],
    ]),
    worktree: path.join(config.worktreesDir, "shop", "feature"),
  };
  yield* fileSystem.makeDirectory(state.worktree, { recursive: true });
  const searched = (folder: string) =>
    ![...state.rules].some((rule) => folder === rule || folder.startsWith(`${rule}/`));

  const run: ProcessRunner.ProcessRunner["Service"]["run"] = ({ stdin }) =>
    Effect.sync(() => {
      const request = JSON.parse(stdin ?? "") as Record<
        "release" | "exclude" | "read",
        ReadonlyArray<string>
      >;
      const added = new Set<string>();
      if (state.answers === "windows") {
        for (const folder of request.release) state.rules.delete(folder);
        for (const folder of request.exclude) {
          if (!searched(folder)) continue;
          state.rules.add(folder);
          added.add(folder);
        }
      }
      const answer =
        state.answers === "old program"
          ? { version: 3, type: "hello" }
          : state.answers === "off"
            ? { type: "fileSearch", folders: [], problem: "off" }
            : {
                type: "fileSearch",
                folders: [...request.exclude, ...request.read].map((folder) => ({
                  path: folder,
                  searched: searched(folder),
                  added: added.has(folder),
                })),
                ...(state.answers === "refuses" && request.exclude.length > 0
                  ? { problem: "refused", code: "0x80070005" }
                  : {}),
              };
      return {
        stdout: `${JSON.stringify(answer)}\n`,
        stderr: "",
        code: null,
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      };
    });

  const layer = WindowsFileSearch.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(ProcessRunner.ProcessRunner, { run }),
        Layer.succeed(ResourceMonitorBinary.ResourceMonitorBinary, {
          resolve: Effect.succeed("t3-resource-monitor"),
        }),
        Layer.succeed(ProjectStore.ProjectStoreV2, {
          listShells: () =>
            Effect.sync(() =>
              [...state.projects].map(
                ([id, workspaceRoot]) => ({ id, workspaceRoot }) as OrchestrationProjectShell,
              ),
            ),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Layer.succeed(Orchestrator.OrchestratorV2, {
          streamDomainEvents: Stream.never,
        } as unknown as Orchestrator.OrchestratorV2["Service"]),
        Layer.succeed(SqlClient.SqlClient, (() =>
          Effect.sync(() => [
            { projectId: shop, worktreePath: state.worktree },
          ])) as unknown as SqlClient.SqlClient),
        Layer.succeed(HostProcess.Platform, "win32"),
      ),
    ),
  );
  const read = yield* WindowsFileSearch.WindowsFileSearch.pipe(
    Effect.map((service) => service.read),
    Effect.provide(layer),
  );
  const keepOut = (project: ProjectId, value: boolean) =>
    settings.updateSettings({
      projectSettingsOverrides: { [project]: { keepOutOfFileSearch: value } },
    });
  return { state, read, keepOut, settings, fileSystem };
});

const layerTest = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "concordia-file-search-" }),
  ServerSettings.layerTest(),
).pipe(Layer.provideMerge(NodeServices.layer));

describe("WindowsFileSearch", () => {
  it.effect("makes rules for the folder and its worktree when it is on, and takes them back", () =>
    Effect.gen(function* () {
      const { state, read, keepOut } = yield* setup;
      yield* read;
      expect(state.rules.size).toBe(0);

      yield* keepOut(shop, true);
      expect(yield* read).toEqual({
        supported: true,
        problem: null,
        projects: [
          { projectId: shop, searched: false, ownRule: true },
          { projectId: blog, searched: true, ownRule: false },
        ],
      });
      expect(state.rules).toEqual(new Set([state.projects.get(shop), state.worktree]));

      yield* keepOut(shop, false);
      yield* read;
      expect(state.rules.size).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("leaves a folder out that the person took out, before and after", () =>
    Effect.gen(function* () {
      const { state, read, keepOut } = yield* setup;
      const folder = state.projects.get(blog)!;
      state.rules.add(folder);
      yield* keepOut(blog, true);
      yield* read;
      yield* keepOut(blog, false);
      expect((yield* read).projects[1]).toEqual({
        projectId: blog,
        searched: false,
        ownRule: false,
      });
      expect(state.rules).toEqual(new Set([folder]));
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("keeps no rule for a removed worktree or a deleted project", () =>
    Effect.gen(function* () {
      const { state, read, settings, fileSystem } = yield* setup;
      yield* settings.updateSettings({ keepOutOfFileSearch: true });
      yield* read;
      expect(state.rules.size).toBe(3);
      yield* fileSystem.remove(state.worktree, { recursive: true });
      yield* read;
      expect(state.rules).toEqual(new Set(state.projects.values()));
      state.projects.delete(shop);
      yield* read;
      expect(state.rules).toEqual(new Set([state.projects.get(blog)]));
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("gives a project inside another its own rule when the outer rule goes", () =>
    Effect.gen(function* () {
      const { state, read, keepOut } = yield* setup;
      const inner = `${state.projects.get(shop)}/inner`;
      state.projects.set(blog, inner);
      yield* keepOut(shop, true);
      yield* read;
      yield* keepOut(blog, true);
      yield* read;
      expect(state.rules.has(inner)).toBe(false);
      yield* keepOut(shop, false);
      yield* read;
      expect(state.rules).toEqual(new Set([inner]));
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("says what Windows did when it refuses or is off, and catches up later", () =>
    Effect.gen(function* () {
      const { state, read, keepOut } = yield* setup;
      yield* keepOut(shop, true);
      state.answers = "refuses";
      expect(yield* read).toMatchObject({
        problem: "refused",
        projects: [{ searched: true, ownRule: false }, {}],
      });
      state.answers = "off";
      expect(yield* read).toEqual({ supported: true, problem: "off", projects: [] });
      state.answers = "windows";
      expect(yield* read).toMatchObject({
        problem: null,
        projects: [{ searched: false, ownRule: true }, {}],
      });

      // A rule that could not be taken back is not forgotten.
      state.answers = "off";
      yield* keepOut(shop, false);
      yield* read;
      state.answers = "windows";
      yield* read;
      expect(state.rules.size).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("does not make a rule again that the person took away", () =>
    Effect.gen(function* () {
      const { state, read, keepOut } = yield* setup;
      yield* keepOut(shop, true);
      yield* read;
      state.rules.clear();
      expect((yield* read).projects[0]?.searched).toBe(true);
      expect(state.rules.size).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("cannot do it with an older monitor program", () =>
    Effect.gen(function* () {
      const { state, read, keepOut } = yield* setup;
      state.answers = "old program";
      yield* keepOut(shop, true);
      expect(yield* read).toEqual({ supported: false, problem: null, projects: [] });
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );
});
