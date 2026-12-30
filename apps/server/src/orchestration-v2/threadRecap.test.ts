import { expect, it } from "@effect/vitest";
import type { OrchestrationV2Run } from "@concordia/contracts";
import { MessageId, type OrchestrationV2ConversationMessage, RunId } from "@concordia/contracts";
import * as DateTime from "effect/DateTime";

import { deriveThreadRecap, recordedCommits, type ThreadRecapItem } from "./threadRecap.ts";

const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

const run = (ordinal: number, status: string, endedAt: number | null) =>
  ({
    id: RunId.make(`run-${ordinal}`),
    ordinal,
    status,
    userMessageId: MessageId.make(`prompt-${ordinal}`),
    startedAt: DateTime.makeUnsafe(at(0)),
    completedAt: endedAt === null ? null : DateTime.makeUnsafe(at(endedAt)),
  }) as OrchestrationV2Run;

const item = (runOrdinal: number, ordinal: number, minute: number, body: object) =>
  ({
    runId: RunId.make(`run-${runOrdinal}`),
    ordinal,
    updatedAt: at(minute),
    ...body,
  }) as ThreadRecapItem;

const commit = (subject: string) => ({
  type: "command_execution",
  input: `git commit -m "${subject}"`,
  output: `[main 1a2b3c4] ${subject}\n 1 file changed`,
});

const recap = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  items: ReadonlyArray<ThreadRecapItem>,
  since = 5,
  prompts: ReadonlyMap<MessageId, OrchestrationV2ConversationMessage> = new Map(),
) =>
  deriveThreadRecap({
    thread: {},
    runs,
    prompts,
    requests: new Map(),
    items,
    since: Date.parse(at(since)),
  });

it.each([
  ["git commit -m x", "[main 1a2b3c4] One\n[main 2b3c4d5] Two", ["One", "Two"]],
  [
    "cd app && git -C . -c user.name=a commit -m x",
    "[main (root-commit) 1a2b3c4] First",
    ["First"],
  ],
  ["git commit -qm x", "", [null]],
  ['git commit -q --message="Say \\"no\\" to \\`rm\\`"', "", ['Say "no" to `rm`']],
  ["git add -A && git commit -qm 'Don'\\''t skip rows' && git push", "", ["Don't skip rows"]],
  ['git commit -qm "$message"', "", [null]],
  ["git commit -qm \"$(cat <<'EOF'\nFix the export\n\nWhy\nEOF\n)\"", "", ["Fix the export"]],
  ["git diff --cached --quiet || git commit -m x", "", []],
  ["git commit -m 'make -q work' > log; grep -q done log", "", []],
  ["git commit -m x", "On branch main\nnothing to commit, working tree clean", []],
  ["git log --grep commit", "[main 1a2b3c4] Quoted in a log", []],
  ["echo 'git commit'", "[main 1a2b3c4] Not a commit", []],
])("reads the commits of %j from what git printed", (input, output, subjects) => {
  expect(recordedCommits(input, output).map((entry) => entry.subject)).toEqual(subjects);
});

it("counts only what was recorded after the user left, and points at the reply beside it", () => {
  const result = recap(
    [run(1, "completed", 3), run(2, "completed", 9)],
    [
      item(1, 1, 2, commit("Before")),
      item(2, 10, 4, commit("Still before, in the run that was going")),
      item(2, 11, 6, { type: "assistant_message", messageId: "reply-1", opening: "Reading" }),
      item(2, 12, 7, commit("After")),
      item(2, 13, 9, { type: "assistant_message", messageId: "reply-2", opening: "It works." }),
      item(2, 14, 9, { type: "checkpoint", files: [{ path: "a" }, { path: "b" }, { path: "a" }] }),
    ],
  );
  expect(result).toMatchObject({
    finished: {
      count: 1,
      messageId: "reply-2",
      results: [{ messageId: "reply-2", opening: "It works." }],
    },
    commits: { count: 1, subject: "After", sha: "1a2b3c4", messageId: "reply-1" },
    files: { count: 2, runId: "run-2" },
    failed: null,
  });
});

it("reports a failure only while no later run succeeded", () => {
  const error = item(1, 1, 7, { type: "error", message: "Port in use" });
  expect(recap([run(1, "failed", 7)], [error]).failed?.message).toBe("Port in use");
  expect(recap([run(1, "failed", 7), run(2, "completed", 9)], [error]).failed).toBeNull();
});

it("counts neither an account switch nor a fresh session as a finished turn", () => {
  const limit = item(1, 1, 7, { type: "error", message: "Usage limit reached" });
  const goesOn = [run(1, "failed", 7), run(2, "running", null)];
  expect(recap(goesOn, [limit])).toEqual(recap([], []));
  expect(recap([goesOn[0]!, run(2, "completed", 9)], [limit])).toMatchObject({
    finished: { count: 1 },
    failed: null,
  });
});

it("is empty when nothing happened since", () => {
  const items = [item(1, 1, 3, commit("Before"))];
  expect(recap([run(1, "completed", 3)], items)).toEqual(recap([], []));
});

it("counts an amended commit once, by its last subject", () => {
  const amended = {
    ...commit("Second try"),
    input: "git commit --amend -m 'Second try'",
    output: "[main 2b3c4d5] Second try",
  };
  const items = [item(1, 1, 6, commit("First try")), item(1, 2, 7, amended)];
  expect(recap([run(1, "completed", 8)], items).commits).toMatchObject({
    count: 1,
    subject: "Second try",
    sha: "2b3c4d5",
  });
});

it("puts the user's own words beside a result, and nobody else's", () => {
  const prompt = (createdBy: string) =>
    ({
      id: "prompt-1",
      role: "user",
      text: "Fix the\n\nexport",
      createdBy,
    }) as OrchestrationV2ConversationMessage;
  const reply = item(1, 1, 7, { type: "assistant_message", messageId: "reply", opening: "Fixed." });
  const asked = (createdBy: string) =>
    recap(
      [run(1, "completed", 7)],
      [reply],
      5,
      new Map([[MessageId.make("prompt-1"), prompt(createdBy)]]),
    ).finished.results?.[0]?.asked;
  expect(asked("user")).toBe("Fix the export");
  expect(asked("agent")).toBeUndefined();
});

it("does not count the compaction Concordia runs in an idle chat", () => {
  const prompt = {
    role: "user",
    text: "/compact",
    attachments: [],
    createdBy: "agent",
    creationSource: "server",
    idleCompaction: "beforeCacheExpires",
  } as unknown as OrchestrationV2ConversationMessage;
  const runs = [run(1, "completed", 3), run(2, "completed", 9)];
  const prompts = new Map([[MessageId.make("prompt-2"), prompt]]);
  expect(recap(runs, [], 5, prompts).finished).toEqual({ count: 0, messageId: null, results: [] });
  expect(recap(runs, []).finished.count).toBe(1);
});
