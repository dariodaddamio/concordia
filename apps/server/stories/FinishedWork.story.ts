import { assert, describe, it } from "@effect/vitest";
import { CheckpointId, CheckpointScopeId } from "@concordia/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const page = (id: string, showId: string, itemIds: ReadonlyArray<string>, path?: string) => ({
  id,
  type: "dynamic_tool" as const,
  status: "completed" as const,
  toolName: "mcp__concordia__show_beside_chat",
  input: path === undefined ? {} : { items: [{ path }] },
  output: {
    besideChat: {
      id: showId,
      title: "Login page",
      items: itemIds.map((item) => ({
        id: item,
        kind: "page",
        attachmentId: `${id}-${item}`,
        name: `${item}.html`,
        mimeType: "text/html",
        caption: `Version ${item}`,
      })),
    },
  },
});
const wrote = (id: string, ...paths: ReadonlyArray<string>) => ({
  id,
  type: "file_change" as const,
  status: "completed" as const,
  fileName: paths[0]!,
  changes: paths.map((path) => ({ operation: "add", path })),
});

describe("Spec: Finished work the user has not looked at", () => {
  it.effect("a visit covers the result but not a page that was never on screen", () => {
    const story = Story.make({ name: "finished-work-seen" });
    const t1 = Thread.ref("finished-seen");
    const key = `shown:${t1}:login:a`;
    const other = `shown:${t1}:login:b`;
    let before: string | undefined;
    return story(
      Story.runningTurn(t1, "draw the login page"),
      Story.emit(Provider.turnItem(t1, page("call-1", "login", ["a", "b"]))),
      Story.advance("1 minute"),
      Story.emit(Provider.assistantMessage(t1, "Two versions of the login page are ready.")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.shell(t1, ({ finishedWork, lastVisitedAt }) => {
        before = DateTime.formatIso(lastVisitedAt!);
        assert.equal(finishedWork?.result?.opening, "Two versions of the login page are ready.");
        assert.deepEqual(
          finishedWork?.shown?.map((item) => [item.key, item.label]),
          [
            [key, "Version a"],
            [other, "Version b"],
          ],
        );
      }),

      Story.advance("1 minute"),
      Story.when(Thread.visit(t1)),
      Story.shell(t1, ({ finishedWork }) => {
        assert.isUndefined(finishedWork?.result);
        assert.lengthOf(finishedWork?.shown ?? [], 2);
      }),

      Story.when(Thread.markFinishedWork(t1, { seen: true, keys: [key] })),
      Story.shell(t1, ({ finishedWork }) =>
        assert.deepEqual(
          finishedWork?.shown?.map((item) => item.key),
          [other],
        ),
      ),

      // Undo brings back the item, and with the earlier visit the result.
      Story.when(Thread.markFinishedWork(t1, { seen: true, keys: [other] })),
      Story.shell(t1, ({ finishedWork }) => assert.isUndefined(finishedWork)),
      Story.when(
        Thread.markFinishedWork(t1, { seen: false, keys: [other], visitedAt: () => before! }),
      ),
      Story.shell(t1, ({ finishedWork }) => {
        assert.isDefined(finishedWork?.result);
        assert.deepEqual(
          finishedWork?.shown?.map((item) => item.key),
          [other],
        );
      }),
    );
  });

  it.effect("a subagent's page and hidden files wait under the chat that asked", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "finished-work-story-" });
      const story = Story.make({ name: "finished-work-owner" });
      const parent = Thread.ref("finished-parent");
      const child = Thread.ref("finished-child");
      const hidden = "file:_notes/tmp/plan.md";
      return yield* story(
        Story.when(Thread.create(parent, { worktreePath: root })),
        Story.when(Thread.send(parent, "have a helper draw it")),
        Story.turnStarts(parent, "have a helper draw it"),
        Story.emit(Provider.nativeChild(parent, { child, status: "running" })),
        Story.emit(
          Provider.turnItem(
            parent,
            wrote("child-files", `${root}/_shots/login.png`, `${root}/_notes/tmp/plan.md`),
            child,
          ),
        ),
        // Showing a file takes it off the list of files nobody showed.
        Story.emit(
          Provider.turnItem(
            parent,
            page("child-page", "login", ["a"], `${root}/_shots/login.png`),
            child,
          ),
        ),
        Story.emit(Provider.nativeChild(parent, { child, status: "completed" })),
        Story.emit(
          Provider.turnItem(
            parent,
            wrote(
              "own-files",
              `${root}/src/login.ts`,
              `${root}/node_modules/x/README.md`,
              "/tmp/scratch.md",
              "docs/login.md",
            ),
          ),
        ),
        Story.emit(
          Provider.turnItem(parent, {
            id: "checkpoint",
            type: "checkpoint",
            status: "completed",
            checkpointId: CheckpointId.make("checkpoint:finished"),
            scopeId: CheckpointScopeId.make("scope:finished"),
            files: ["docs/login.md", "_notes/tmp/plan.md"].map((path) => ({
              path,
              kind: "added",
              additions: 1,
              deletions: 0,
            })),
          }),
        ),
        Story.emit(Provider.assistantMessage(parent, "Done, the page is ready.")),
        Story.emit(Provider.turnCompleted(parent)),
        Story.shell(child, ({ finishedWork }) => assert.isUndefined(finishedWork)),
        Story.shell(parent, ({ finishedWork }) => {
          assert.deepEqual(
            finishedWork?.shown?.map((item) => [item.threadId, item.label]),
            [[child, "Version a"]],
          );
          assert.sameMembers(finishedWork?.files?.map((file) => file.path) ?? [], [
            "_notes/tmp/plan.md",
            "docs/login.md",
          ]);
        }),

        // The chat lists the change to docs/login.md, so opening it covers that file only.
        Story.advance("1 minute"),
        Story.when(Thread.visit(parent)),
        Story.shell(parent, ({ finishedWork }) => {
          assert.deepEqual(
            finishedWork?.files?.map((file) => file.key),
            [hidden],
          );
          assert.lengthOf(finishedWork?.shown ?? [], 1);
        }),

        // A provider can report a finished call again. The seen mark holds until a new one.
        Story.when(Thread.markFinishedWork(parent, { seen: true, keys: [hidden] })),
        Story.when(Thread.send(parent, "go on")),
        Story.turnStarts(parent, "go on"),
        Story.emit(Provider.turnItem(parent, wrote("child-files", "_notes/tmp/plan.md"), child)),
        Story.shell(parent, ({ finishedWork }) => assert.isUndefined(finishedWork?.files)),
        Story.emit(Provider.turnItem(parent, wrote("later-files", "_notes/tmp/plan.md"), child)),
        Story.shell(parent, ({ finishedWork }) => assert.lengthOf(finishedWork?.files ?? [], 1)),
        Story.emit(Provider.turnCompleted(parent)),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
