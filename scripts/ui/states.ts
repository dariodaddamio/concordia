// The made-up states `vp run ui --state` offers. Each is made through the app's own API with
// stand-in agents, so the server and the page treat it like real work.
import * as NodeSqlite from "node:sqlite";

import { writeFakeCli } from "@concordia/provider-testing/fakeCli";
import {
  type BoardEntryWrite,
  CommandId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  MessageId,
  type ThreadId,
} from "@concordia/contracts";
import * as HostProcess from "@concordia/shared/HostProcess";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { FakeGitHub } from "../metrics/core/forge.ts";
import { connectRpc } from "../scenarios/rpc.ts";
import { run } from "../scenarios/shell.ts";
import { ISSUE_LABEL } from "./issues.ts";
import { showcaseHome } from "./showcase/accounts.ts";
import {
  ASK_BACK_CHATS,
  BOX_CHATS,
  SHOWCASE_CHATS,
  TODO_CHATS,
  SHOWCASE_PICTURES,
  type ShowcaseChat,
} from "./showcase/chats.ts";

/** How the thread row looks once the state is there. */
type Reached = (thread: OrchestrationV2ThreadShell) => boolean;

interface Chat {
  readonly title: string;
  readonly instance: "devReplay" | "madeUp" | "madeUpBackground" | ShowcaseChat["account"];
  readonly recording: string;
  readonly reached: Reached;
  /** The project's folder name; the first one has the files the other states use. */
  readonly project?: string;
  readonly board?: Board;
  /** Its agent asks for no permission, and may show files from the computer. */
  readonly fullAccess?: boolean;
  readonly seen?: true;
  /** What the person writes, one message after the other. Default: the title. */
  readonly messages?: ReadonlyArray<Pick<ShowcaseChat["turns"][number], "user" | "before">>;
}

const running: Reached = (thread) => thread.status === "running";
const waits: Reached = (thread) => thread.pendingRuntimeRequest !== null;
const finished: Reached = (thread) => thread.status === "completed";
const turnEnded: Reached = (thread) => waits(thread) && finished(thread);
const runsCommand: Reached = (thread) => (thread.pendingBackgroundTasks?.length ?? 0) > 0;
const failed: Reached = (thread) => thread.status === "failed";
const paused: Reached = (thread) => thread.lastErrorClass === "usage_limit";

const BUSY_TITLES = [
  "Fix the login form",
  "Move settings to their own page and keep the old links working",
  "Upgrade the test runner",
  "Why is the build slow?",
  "Add dark mode to the emails",
  "Review the payment change",
  "Translate the welcome page",
  "Clean up old feature flags",
];

/** What an agent put on a board, one write after the other, and when each entry got there. */
interface Board {
  readonly writes: ReadonlyArray<ReadonlyArray<BoardEntryWrite>>;
  /** Minutes ago, in the order in which the entries were added. */
  readonly ages: ReadonlyArray<number>;
}

const HOUR = 60;
const DAY = 24 * HOUR;

/** Seven answers, four decisions, an open question as long as a paragraph, a removed entry. */
const BOARD: Board = {
  writes: [
    [
      { text: "Which port does the shop use?", answer: "Port 8080." },
      { text: "Can we keep the old links?", answer: "Yes. The new server sends each one on." },
      {
        text: "What does the new server cost?",
        answer: "**24 € a month**, 9 € more than today. The first month is free.",
      },
      {
        text: "What happens to the pictures of products we no longer sell?",
        answer:
          "They stay where they are, and nothing links to them.\n\n- 1,240 pictures, 3.1 GB in all.\n- Moving them costs about 20 minutes and no money.\n- Search engines still know 85 of them, so taking them away would break those results.\n\n| Folder | Pictures | Size |\n| --- | ---: | ---: |\n| `products/2024` | 410 | 1.2 GB |\n| `products/2025` | 830 | 1.9 GB |\n\nMy advice is to move them now and to look again in spring. Then the list of old products is complete, and one command takes away what nobody opened since the move. Before that it asks you, with the number of pictures and their size.",
      },
      {
        text: "هل يمكن للعملاء الدفع أثناء النقل؟",
        answer: "نعم. تبقى صفحة الدفع على الخادم القديم حتى ينتهي النقل. بعد ذلك تنتقل هي أيضًا.",
      },
      {
        text: "I looked at the orders of last week and saw that some have two addresses, one for the bill and one for the parcel, and that the old shop shows only the first one in the overview. My colleague says that this was on purpose because of the printer, but nobody remembers which printer that was. Does the new server keep both addresses, and does the overview still print on one page?",
        answer:
          "Both addresses stay. The overview shows the one for the parcel, and the bill keeps its own. One page is enough for up to 40 orders.",
      },
      { text: "Who can see the backups?", answer: "Only you and Mara." },
      { text: "Is the old server still paid for?", answer: "Until March." },
    ],
    [
      {
        kind: "decision",
        text: "When does the move happen?",
        answer: "On Sunday night, when the fewest orders come in.",
      },
      {
        kind: "decision",
        text: "Which of the three pages goes first?",
        answer: "The front page, then the prices. The blog waits.",
      },
      {
        kind: "decision",
        text: "What do customers see while the shop is closed?",
        answer: "A page with the time at which it opens again",
      },
      { kind: "decision", text: "The old server stays on for four more weeks" },
      {
        text: "On my phone the basket was empty after I signed in, although I had put three things in it on the computer before. My brother had the same last month and wrote to us, and I found two more letters about it from the spring. Will orders or baskets get lost during the move, and can we tell the people who wrote to us that this is over?",
      },
    ],
    [
      { id: "1", answer: "Port 443. It was 8080 until the certificate was there." },
      { id: "8", state: "removed" },
    ],
  ],
  ages: [
    40,
    2 * HOUR,
    3 * HOUR,
    DAY + HOUR,
    DAY + 2 * HOUR,
    DAY + 5 * HOUR,
    9 * DAY,
    9 * DAY + HOUR,
    70,
    DAY + 3 * HOUR,
    4 * DAY,
    9 * DAY + 2 * HOUR,
    25,
  ],
};

const PRICES_BOARD: Board = {
  writes: [
    [
      { text: "Do the prices include tax?", answer: "Yes, on every page and in the basket." },
      { text: "Who writes the text for the yearly plan?" },
      {
        kind: "decision",
        text: "How many plans do we show?",
        answer: "Three. The one for companies has no price, only a button to write to us.",
      },
    ],
  ],
  ages: [90, 2 * DAY, DAY + 4 * HOUR],
};

const SHOWCASE_ENDS = { working: running, asks: waits, finished, paused };
const playedChats = (chats: ReadonlyArray<ShowcaseChat>): ReadonlyArray<Chat> =>
  chats.map(({ title, project, account, model, ends, seen, turns }) => ({
    title,
    project,
    instance: account,
    recording: model,
    reached: SHOWCASE_ENDS[ends],
    fullAccess: !turns.some(({ steps }) => steps.some(({ approve }) => approve)),
    messages: turns,
    ...(seen === undefined ? {} : { seen }),
  }));

const PAGE = "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e01-html";
const PLAN_PAGES = [
  "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e05-html",
  "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e06-html",
  "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e07-html",
];
const PLAN_NOTE = "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e08-md";
const PLAN_EXPLANATION = [
  "The garden shop can ship one box on a fixed day or let people order any plants that are in stock. The box is easier to pack because the same six plants go into every parcel. With individual orders, the shop has to hold enough of every plant people might pick.",
  "I checked both pages against the made-up stock list. The current draft shows the monthly box first, with single orders beneath it. An earlier draft put the two options on equal footing, and the first draft only offered the box.",
  "The choice affects what people see on their first visit. The supplier can fill a trial run without extra space, so we can change the order after the first week if visitors miss the individual plants.",
  "**If nobody answers, the existing order page stays in place.**",
].join("\n\n");
const PICTURES = [
  "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e02-svg",
  "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e03-svg",
  "made-up-0b54a1de-6a53-4c0e-9d43-0d6d1c0a5e04-svg",
];
const picture = (name: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><rect width="640" height="400" fill="${color}"/><text x="320" y="210" text-anchor="middle" font-family="sans-serif" font-size="40" fill="white">${name}</text></svg>`;
/** The files behind what the made-up agents show. */
const ATTACHMENTS = {
  [PAGE]:
    "<!doctype html><title>Prices</title><body style='font-family:sans-serif;padding:2rem'><h1>Prices</h1><p>Three plans, billed by the month.</p></body>",
  [PICTURES[0]!]: picture("Before", "#7a4b2a"),
  [PICTURES[1]!]: picture("After", "#2a5f7a"),
  [PICTURES[2]!]: picture("On a phone", "#3d6b3f"),
  ...Object.fromEntries(
    PLAN_PAGES.map((id, i) => [
      id,
      `<!doctype html><title>Garden shop, draft ${i + 1}</title><body style="font: 18px system-ui; padding: 2rem; background: #f2f6ec; color: #213524"><h1>Garden shop, draft ${i + 1}</h1><p>${["Monthly box only", "Two ways to order", "Monthly box first"][i]}</p></body>`,
    ]),
  ),
  [PLAN_NOTE]: `# First delivery\n\n${PLAN_EXPLANATION}\n\n## Stock\n\nThe trial run needs six varieties.\n\n## Packing\n\nPack all boxes on the same morning.\n\n## Review\n\nCheck where visitors click after one week.\n`,
};
/** What the made-up agents say they wrote, in the project that they work in. */
const WRITTEN = {
  "_notes/market-review.md": "# Market review\n\nFour rivals, two of them cheaper.\n",
  "_notes/sources.csv": "name,price\nA,9\nB,12\n",
  "docs/plans.md": "# Plans\n",
};

// In the order of their programs in `computerMonitor`.
const COMPUTER_CHATS: ReadonlyArray<Chat> = [
  ...["Make the product page load faster", "Tidy up the shop"].map((title) => ({
    title,
    instance: "devReplay" as const,
    recording: "bench-stream",
    reached: running,
  })),
  ...["Captain", "Explain the project"].map((title) => ({
    title,
    instance: "devReplay" as const,
    recording: "multi-turn",
    reached: finished,
  })),
  {
    title: "Pick a schema style",
    instance: "devReplay",
    recording: "question",
    reached: waits,
  },
];

interface State {
  readonly description: string;
  /** Null leaves the app as a new user finds it, without a project. */
  readonly chats: ReadonlyArray<Chat> | null;
}

export const STATES = {
  empty: { description: "a new install, on its welcome page", chats: null },
  setup: {
    description: "a new install with two Claude accounts, on its welcome page; Start asks the rest",
    chats: null,
  },
  "two-accounts": {
    description: "a chat, and two Claude accounts from before anyone was asked about limits",
    chats: [
      {
        title: "Explain the project",
        instance: "devReplay",
        recording: "multi-turn",
        reached: finished,
      },
    ],
  },
  "no-chats": { description: "one project, no chats", chats: [] },
  chat: {
    description: "one finished chat",
    chats: [
      {
        title: "Explain the project",
        instance: "devReplay",
        recording: "multi-turn",
        reached: finished,
      },
    ],
  },
  finished: {
    description: "four chats in two projects that finished unseen, with things to look at",
    chats: [
      {
        title: "Explain the project",
        instance: "devReplay",
        recording: "multi-turn",
        reached: finished,
      },
      ...[
        { title: "Compare us with four rivals", recording: "wrote", project: "website" },
        { title: "Draw the new page with our prices", recording: "showed", project: "website" },
        {
          title:
            "Why does the import of very old accounts with more than one address stop halfway on slow machines?",
          recording: "answered",
        },
      ].map((chat) => ({ ...chat, instance: "madeUp" as const, reached: finished })),
    ],
  },
  busy: {
    description: "eight chats that work",
    chats: BUSY_TITLES.map((title) => ({
      title,
      instance: "devReplay",
      recording: "bench-stream",
      reached: running,
    })),
  },
  question: {
    description: "a chat that waits for an answer",
    chats: [
      {
        title: "Pick a schema style",
        instance: "devReplay",
        recording: "question",
        reached: waits,
      },
    ],
  },
  "answer-later": {
    description:
      "three chats whose agents ended their turn with questions open, so an answer starts a new turn: one question, one with a long text after it, and three on one card",
    chats: [
      {
        title: "Write the price list",
        instance: "madeUp",
        recording: "leftQuestion",
        reached: turnEnded,
      },
      {
        title: "Decide about shipping",
        instance: "madeUp",
        recording: "leftQuestionEarly",
        reached: turnEnded,
      },
      {
        title: "Open the shop",
        instance: "madeUp",
        recording: "leftQuestions",
        reached: turnEnded,
      },
    ],
  },
  decision: {
    description: "a chat that waits for an answer to a long question with a table",
    chats: [
      {
        title: "Plan the first release",
        instance: "madeUp",
        recording: "decision",
        reached: waits,
      },
    ],
  },
  explanation: {
    description: "a long explanation, three drafts and a decision that waits for an answer",
    chats: [
      {
        title: "Plan the garden shop",
        instance: "madeUp",
        recording: "explanation",
        reached: waits,
      },
    ],
  },
  questions: {
    description: "a chat that waits for the answers to three questions on one card",
    chats: [
      { title: "Set up the shop", instance: "madeUp", recording: "questions", reached: waits },
    ],
  },
  approval: {
    description: "a chat that waits for permission",
    chats: [
      {
        title: "Write the config file",
        instance: "devReplay",
        recording: "approval",
        reached: waits,
      },
    ],
  },
  board: {
    description:
      "a chat with twelve questions, answers and decisions on its board, one with three, and one with an empty board",
    chats: [
      {
        title: "Move the shop to the new server",
        instance: "madeUp",
        recording: "answered",
        reached: finished,
        board: BOARD,
      },
      {
        title: "Draw the new page with our prices",
        instance: "madeUp",
        recording: "answered",
        reached: finished,
        board: PRICES_BOARD,
      },
      {
        title: "Explain the project",
        instance: "devReplay",
        recording: "multi-turn",
        reached: finished,
      },
    ],
  },
  limit: {
    description: "a chat that stopped at a usage limit",
    chats: [
      {
        title: "Refactor the parser",
        instance: "madeUp",
        recording: "limit",
        reached: paused,
      },
    ],
  },
  full: {
    description: "two chats whose message no longer fit the context, and one that is nearly full",
    chats: [
      {
        title: "Explain the import",
        instance: "madeUp",
        recording: "nearlyFull",
        reached: finished,
      },
      { title: "Read every log", instance: "madeUp", recording: "overflowed", reached: failed },
      { title: "Write the review", instance: "madeUp", recording: "wroteFull", reached: failed },
    ],
  },
  cloud: {
    description: "two Claude accounts with agents in the cloud, on /cloud-agents",
    chats: [
      { title: "Captain", instance: "madeUp", recording: "captain", reached: finished },
      {
        title: "Compare the shop with its rivals and write to our customers",
        instance: "madeUp",
        recording: "review",
        reached: finished,
      },
    ],
  },
  "cloud-start": {
    description:
      "two Claude accounts and no chats, to start agents in the cloud from: website has work that GitHub lacks, shop has none. A task that starts with 'refuse' does not start, one with 'trust' gets a question first, and one with 'stuck' cannot be brought here",
    chats: [],
  },
  waiting: {
    description:
      "chats that wait: for a cloud agent while another finished; with a command for two agents, one of them quiet; with a command for one quiet agent; and with a command alone",
    chats: [
      {
        title: "Compare the shop with its rivals",
        instance: "madeUp",
        recording: "review",
        reached: finished,
      },
      {
        title: "Captain",
        instance: "madeUpBackground",
        recording: "captainWaits",
        reached: runsCommand,
      },
      {
        title: "Make the search find product names",
        instance: "madeUpBackground",
        recording: "searchWaits",
        reached: runsCommand,
      },
      {
        title: "Make every picture smaller",
        instance: "madeUpBackground",
        recording: "convert",
        reached: runsCommand,
      },
    ],
  },
  computer: {
    description: "a busy computer: chats and other programs behind the meter in the sidebar",
    chats: COMPUTER_CHATS,
  },
  "computer-calm": {
    description: "the same computer with room to spare",
    chats: COMPUTER_CHATS,
  },
  issues: {
    description:
      "issues that need a decision on a made-up GitHub, and a project on GitLab that has none",
    chats: [],
  },
  skills: {
    description: "a finished chat that used four skills and read one, and one that waits",
    chats: [
      {
        title: "Use $product-writing to write the page about our plans",
        instance: "madeUp",
        recording: "skills",
        reached: finished,
      },
      {
        title: "Check the page once more",
        instance: "madeUp",
        recording: "skillsAtWork",
        reached: waits,
      },
    ],
  },
  showcase: {
    description: "ten chats in four projects on three accounts, for pictures of the app",
    chats: playedChats(SHOWCASE_CHATS),
  },
  "ask-back": {
    description:
      "five chats that wait for an answer, to ask back on: one question after a long explanation, with a table and three plans beside it, one short question, four on one card, two from Claude's own question tool, and one long question. The agent replies and shows the card again",
    chats: playedChats(ASK_BACK_CHATS),
  },
  box: {
    description:
      "two chats with things for the person: a pull request to merge that holds up work, and for when there is time a command to run, a letter to check and a decision",
    chats: playedChats(BOX_CHATS),
  },
  todos: {
    description:
      "four chats with eight things for the person, two of which hold up work. An answer to 'Whose name' keeps the agent at work, 'Ten percent' ends the turn, and done banners make it fail",
    chats: playedChats(TODO_CHATS),
  },
  long: {
    description: "a finished chat with 2,000 rows, folded under 'Worked for'",
    chats: [
      { title: "Check every module", instance: "madeUp", recording: "long", reached: finished },
    ],
  },
} satisfies Record<string, State>;

export type StateName = keyof typeof STATES;
export const STATE_NAMES = Object.keys(STATES) as [StateName, ...StateName[]];

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const PROMPT = { kind: "request", method: "session/prompt", params: "<any>" };

const update = (value: Record<string, unknown>) => ({
  type: "emit_inbound",
  afterMs: 0,
  frame: {
    kind: "notification",
    method: "session/update",
    params: { sessionId: "made-up", update: value },
  },
});
const text = (value: string) =>
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });

const SKILL_FILES = {
  ".claude/skills/product-writing/SKILL.md":
    "---\nname: product-writing\ndescription: How we write about what we sell.\n---\n\n# Product writing\n\nSay what it does before you say why it is good.\n",
  ".claude/skills/spelling/SKILL.md":
    "---\nname: spelling\n---\n\nWrite numbers up to ten as words.\n",
};
const skillCall = (skill: string, args?: string) =>
  update({
    sessionUpdate: "tool_call",
    toolCallId: `skill-${skill}`,
    kind: "other",
    title: "Skill",
    status: "completed",
    rawInput: { skill, ...(args === undefined ? {} : { args }) },
    rawOutput: `Launching skill: ${skill}`,
  });
const readSkillFile = (path: keyof typeof SKILL_FILES) =>
  update({
    sessionUpdate: "tool_call",
    toolCallId: `read-${path}`,
    kind: "read",
    title: `Read ${path}`,
    status: "completed",
    rawInput: { path: `<workspace>/${path}` },
    locations: [{ path: `<workspace>/${path}` }],
    content: [{ type: "content", content: { type: "text", text: SKILL_FILES[path] } }],
  });

/** Each command and the sentence after it is a row, 2,000 in all. */
const longTurn = Array.from({ length: 1_000 }, (_, index) => [
  update({
    sessionUpdate: "tool_call",
    toolCallId: `check-${index + 1}`,
    kind: "execute",
    title: `check module-${index + 1}`,
    status: "completed",
    rawInput: { command: `check module-${index + 1}` },
    content: [{ type: "content", content: { type: "text", text: "ok" } }],
  }),
  text(`Module ${index + 1} of 1,000 is fine.`),
]).flat();

const transcript = (frames: ReadonlyArray<unknown>, answer: Record<string, unknown>) =>
  [
    { type: "expect_outbound", frame: PROMPT },
    ...frames,
    {
      type: "emit_inbound",
      frame: { kind: "response", method: "session/prompt", ...answer },
    },
  ]
    .map((line) => encodeJson(line))
    .join("\n");

const show = (
  id: string,
  title: string,
  items: ReadonlyArray<Record<string, unknown>>,
  version = id,
) =>
  update({
    sessionUpdate: "tool_call",
    toolCallId: `show-${version}`,
    kind: "other",
    title: "show_beside_chat",
    status: "completed",
    rawInput: { ServerName: "concordia", ToolName: "show_beside_chat", Arguments: { id, title } },
    rawOutput: { besideChat: { id, title, items } },
  });
const wrote = (path: string, newText: string) =>
  update({
    sessionUpdate: "tool_call",
    toolCallId: `write-${path}`,
    kind: "edit",
    title: `Write ${path}`,
    status: "completed",
    locations: [{ path: `<workspace>/${path}` }],
    content: [{ type: "diff", path: `<workspace>/${path}`, oldText: null, newText }],
  });

const CAPTAIN_SCHEDULE = "trig_madeUpCaptain";
const REVIEW_SCHEDULE = "trig_madeUpReview";
const SEARCH_SCHEDULE = "trig_madeUpSearch";
/** What Claude's tool for cloud agents leaves in the chat that started one. */
const newCloudAgent = (scheduleId: string) => ({
  name: "RemoteTrigger",
  toolCallId: scheduleId,
  kind: "other",
  title: "RemoteTrigger",
  status: "completed",
  rawInput: { action: "create" },
  rawOutput: { status: 200, json: encodeJson({ trigger: { id: scheduleId } }) },
});

const startedCloudAgent = (scheduleId: string) =>
  transcript(
    [
      update({ ...newCloudAgent(scheduleId), sessionUpdate: "tool_call" }),
      text("They work in the cloud now. I read their results when they are done."),
    ],
    { result: { stopReason: "end_turn" } },
  );

/** A turn that ends while the command it started goes on. */
const leavesCommand = (
  before: ReadonlyArray<unknown>,
  work: { readonly title: string; readonly command: string; readonly printed: string },
  answer: string,
) => {
  // One id for both, so that what goes on is known as the call that started it.
  const id = "command";
  const terminal = { type: "terminal", terminalId: id };
  const call = { sessionUpdate: "tool_call_update", toolCallId: id, kind: "execute" };
  return transcript(
    [
      ...before,
      update({
        ...call,
        name: "Bash",
        title: work.title,
        status: "in_progress",
        rawInput: { command: work.command, run_in_background: true },
      }),
      update({
        sessionUpdate: "terminal_update",
        terminalId: id,
        // The agent's list of what goes on has only this, so it says what the command is for.
        command: work.title,
        cwd: "<workspace>",
        output: { data: Buffer.from(work.printed).toString("base64") },
      }),
      update({ ...call, title: work.title, status: "in_progress", content: [terminal] }),
      update({ sessionUpdate: "state_update", state: "running", background: [terminal] }),
      update({
        sessionUpdate: "agent_message_chunk",
        messageId: "answer",
        content: { type: "text", text: answer },
      }),
      update({
        sessionUpdate: "state_update",
        state: "idle",
        stopReason: "end_turn",
        background: [terminal],
      }),
    ],
    { result: {} },
  );
};

const LONG_QUESTION = {
  id: "first",
  header: "First delivery",
  question:
    "What should the garden shop offer first: a box of seedlings every month, or single orders?",
  options: [
    {
      label: "Monthly box, packed by hand",
      description:
        "The first boxes are packed by hand before anything new is built. Single orders stay possible beside it, without a page of their own for now. The box holds one thing: six seedlings that fit the month, with a card that says where to plant them. If fewer than half of the first customers order a second box, the shop stops offering it.",
      recommended: true,
    },
    {
      label: "Single orders first",
      description:
        "Customers choose every plant themselves. This has to wait until the stock list is right, because a plant that is sold out cannot be sent. The monthly box comes later. The shop then has no regular orders at the start.",
    },
    {
      label: "Ask the customers first",
      description:
        "Decide nothing yet. Put the question on the order page for two weeks, then choose. The shop loses the start of the season, when most seedlings are sold.",
    },
  ],
  evidence: {
    reason:
      "The notes say that the shop should get orders all year, and most of them come in spring. A box evens that out, but needs a hand to pack it. This decides which page is built next. No customer has been asked yet. If you don't answer, nothing is built or changed.",
    blocks: [
      {
        _tag: "table",
        title: "What each way needs, by the made-up order list",
        columns: ["Way", "Needs each month", "Biggest risk"],
        rows: [
          ["Box", "40 boxes", "People try one box and stop"],
          ["Single orders", "120 orders", "The stock list may be wrong"],
          ["Both", "20 boxes and 60 orders", "Two pages to build and explain at once"],
        ],
      },
    ],
  },
};

const askQuestions = (
  questions: ReadonlyArray<Record<string, unknown>>,
  /** The agent stops waiting then and ends its turn, so the answer starts a new one. */
  leaveAfterMs?: number,
) => ({
  type: "emit_inbound",
  afterMs: 0,
  frame: {
    kind: "request",
    method: "made-up/call_tool",
    params: {
      name: "ask_question",
      arguments: { questions },
      ...(leaveAfterMs === undefined ? {} : { leaveAfterMs }),
    },
  },
});
const SHOP_QUESTIONS = [
  {
    id: "currency",
    header: "Currency",
    question: "Which currency do the prices use?",
    options: [
      { label: "Euro", description: "Most customers pay in it." },
      { label: "US dollar", description: "The supplier's prices are in it." },
    ],
  },
  {
    id: "shipping",
    header: "Shipping",
    question: "Who pays for shipping?",
    options: [
      { label: "The customer", description: "The price is added at the end." },
      { label: "The shop", description: "The products cost a little more." },
    ],
  },
  {
    id: "launch",
    header: "Launch",
    question: "When does the shop open?",
    options: [
      { label: "This week", description: "With twelve products." },
      { label: "Next month", description: "With all products." },
    ],
  },
];

const RECORDINGS = {
  captain: startedCloudAgent(CAPTAIN_SCHEDULE),
  review: startedCloudAgent(REVIEW_SCHEDULE),
  captainWaits: leavesCommand(
    [update({ ...newCloudAgent(CAPTAIN_SCHEDULE), sessionUpdate: "tool_call_update" })],
    {
      title: "Wait for both cloud agents, then read their reports",
      command:
        'J=C:/made-up/watch.json; end=$(( $(date +%s) + 14400 ))\nwhile [ $(date +%s) -lt $end ]; do\n  sleep 300\n  node watch.mjs --once --state "$J" | tee -a watch.log\n  grep -q "all done" watch.log && break\ndone\ncat reports/*.md',
      printed: "09:40 both work\n09:45 both work\n",
    },
    "Both agents work in the cloud. I read their reports when they are done.",
  ),
  searchWaits: leavesCommand(
    [update({ ...newCloudAgent(SEARCH_SCHEDULE), sessionUpdate: "tool_call_update" })],
    {
      title: "Wait until the new search is tested",
      command: "until grep -q tested search.log; do sleep 60; done",
      printed: "",
    },
    "An agent in the cloud builds the search. I look at it when its tests are done.",
  ),
  convert: leavesCommand(
    [],
    {
      title: "Make a small copy of all 640 pictures",
      command: "node scripts/pictures.mjs --from pictures/original --to public --width 1200",
      printed: "211 of 640: harbour.jpg\n212 of 640: old-town-in-the-morning.jpg\n",
    },
    "The pictures take a while. You can go on writing to me.",
  ),
  questions: transcript([text("I need three things from you."), askQuestions(SHOP_QUESTIONS)], {
    result: { stopReason: "end_turn" },
  }),
  leftQuestion: [
    transcript(
      [
        text("I look at the price list."),
        update({
          sessionUpdate: "tool_call",
          toolCallId: "read-prices",
          kind: "read",
          title: "Read README.md",
          status: "completed",
          locations: [{ path: "<workspace>/README.md" }],
        }),
        askQuestions(SHOP_QUESTIONS.slice(0, 1), 1_500),
        text("The list has no currency yet. I go on when you have answered."),
      ],
      { result: { stopReason: "end_turn" } },
    ),
    transcript([text("The prices are in the list now.")], { result: { stopReason: "end_turn" } }),
  ].join("\n"),
  leftQuestionEarly: [
    transcript(
      [
        askQuestions(SHOP_QUESTIONS.slice(1, 2), 1_500),
        text(
          "While you think about it, I compared both ways.\n\n- **The customer pays:** the price of a product looks low, and the whole price is only clear at the end. Some people leave there.\n- **The shop pays:** the price is the same everywhere, but small orders earn less.\n\nMost shops with prices like yours add shipping at the end and send large orders for free. Both can be changed later without a new design, so nothing is lost if the first choice turns out wrong.",
        ),
      ],
      { result: { stopReason: "end_turn" } },
    ),
    transcript([text("I put that in the settings.")], { result: { stopReason: "end_turn" } }),
  ].join("\n"),
  leftQuestions: [
    transcript(
      [text("The shop is ready but for three things."), askQuestions(SHOP_QUESTIONS, 1_500)],
      { result: { stopReason: "end_turn" } },
    ),
    transcript([text("The shop has its settings now.")], { result: { stopReason: "end_turn" } }),
  ].join("\n"),
  decision: transcript(
    [text("I read the research and compared the three ways."), askQuestions([LONG_QUESTION])],
    { result: { stopReason: "end_turn" } },
  ),
  explanation: transcript(
    [
      text("I checked the stock list."),
      ...PLAN_PAGES.map((attachmentId, index) =>
        show(
          "plant-plans",
          "Garden shop drafts",
          [
            {
              id: "page",
              kind: "page",
              attachmentId,
              name: "plans.html",
              mimeType: "text/html",
              caption: `Draft ${index + 1}`,
            },
            {
              id: "note",
              kind: "note",
              attachmentId: PLAN_NOTE,
              name: "delivery.md",
              mimeType: "text/markdown",
              caption: "First delivery",
            },
          ],
          `plant-plans-${index + 1}`,
        ),
      ),
      update({
        sessionUpdate: "tool_call",
        toolCallId: "explanation",
        kind: "other",
        title: "send_to_user",
        rawInput: { ServerName: "concordia", ToolName: "send_to_user", Arguments: {} },
        status: "completed",
        rawOutput: { sentMessage: PLAN_EXPLANATION },
      }),
      askQuestions([
        {
          id: "order",
          header: "First delivery",
          question: "Which option should customers see first?",
          about: "plant-plans",
          options: [
            { label: "Monthly box", description: "Put the box first on the page." },
            { label: "Individual plants", description: "Lead with single orders." },
          ],
        },
      ]),
    ],
    { result: { stopReason: "end_turn" } },
  ),
  answered: transcript(
    [
      text(
        "The import reads every address into memory first. On a machine with little memory it starts to swap after about 40,000 accounts, so it looks as if it had stopped.\n\nReading 500 at a time fixes it.",
      ),
    ],
    { result: { stopReason: "end_turn" } },
  ),
  wrote: transcript(
    [
      ...Object.entries(WRITTEN).map(([path, content]) => wrote(path, content)),
      text("**The review is done.** Two rivals are cheaper, but neither has shared projects."),
    ],
    { result: { stopReason: "end_turn" } },
  ),
  showed: transcript(
    [
      show("prices", "Prices", [
        {
          id: "page",
          kind: "page",
          attachmentId: PAGE,
          name: "prices.html",
          mimeType: "text/html",
          caption: "The page with three plans",
        },
      ]),
      show("compare", "Before and after", [
        {
          id: "before",
          kind: "image",
          attachmentId: PICTURES[0],
          name: "before.svg",
          mimeType: "image/svg+xml",
          caption: "Before: one long table",
        },
        {
          id: "after",
          kind: "image",
          attachmentId: PICTURES[1],
          name: "after.svg",
          mimeType: "image/svg+xml",
          caption: "After: one card for each plan",
        },
        {
          id: "live",
          kind: "page",
          attachmentId: PAGE,
          name: "prices.html",
          mimeType: "text/html",
          caption: "The page itself",
        },
        {
          id: "phone",
          kind: "image",
          attachmentId: PICTURES[2],
          name: "phone.svg",
          mimeType: "image/svg+xml",
          caption: "After, on a phone",
        },
      ]),
      text("The page is ready, with a picture of how it looked before."),
    ],
    { result: { stopReason: "end_turn" } },
  ),
  limit: transcript([text("I will start with the tokenizer.")], {
    // The code Mistral Vibe reports a limit with: the only one the generic adapter knows.
    error: { code: -31_001, message: "You reached your usage limit. It resets at 18:00." },
  }),
  nearlyFull: transcript(
    [
      text("The import reads every address into memory first."),
      update({ sessionUpdate: "usage_update", used: 170_000, size: 200_000 }),
    ],
    { result: { stopReason: "end_turn" } },
  ),
  overflowed: transcript([text("I start with the oldest log.")], {
    error: { code: -32_000, message: "Prompt is too long" },
  }),
  wroteFull: transcript(
    Object.entries(WRITTEN).map(([path, content]) => wrote(path, content)),
    { error: { code: -32_000, message: "Prompt is too long" } },
  ),
  skills: transcript(
    [
      text("I start with how we write about products."),
      skillCall("product-writing", "the page about our plans, for people who do not know us"),
      readSkillFile(".claude/skills/product-writing/SKILL.md"),
      ...longTurn.slice(0, 60),
      skillCall("creator-playbook"),
      readSkillFile(".claude/skills/spelling/SKILL.md"),
      skillCall("page-layout"),
      skillCall("release-notes"),
      text("The page is written. It says what each plan does, and then what it costs."),
    ],
    { result: { stopReason: "end_turn" } },
  ),
  skillsAtWork: transcript(
    [
      skillCall("product-writing", "a last look"),
      text("I read the page from top to bottom, and one price is missing."),
      askQuestions(SHOP_QUESTIONS),
    ],
    { result: { stopReason: "end_turn" } },
  ),
  long: transcript(longTurn, { result: { stopReason: "end_turn" } }),
};

type CloudAccount = "claudeOne" | "claudeTwo";
/** What the made-up accounts run in the cloud, dated back from `now`. */
const madeUpCloud = (now: DateTime.Utc, state: StateName) => {
  const ago = (minutes: number) => DateTime.formatIso(DateTime.subtract(now, { minutes }));
  const cloudSession = (
    id: string,
    title: string,
    minutes: number,
    over: Record<string, unknown> = {},
  ) => ({
    id: `session_madeup${id}`,
    title: `⚡ ${title}`,
    worker_status: "idle",
    environment_kind: "anthropic_cloud",
    repository: { owner: "made-up", name: "website" },
    current_branch: "feat/prices",
    lifecycle_status: "active",
    created_at: ago(minutes + 45),
    updated_at: ago(minutes),
    last_event_at: ago(minutes),
    ...over,
  });
  const shop = {
    repository: { owner: "made-up", name: "shop" },
    current_branch: "orders/new-table",
  };
  const working = { worker_status: "running" };
  const asks = { summary: { status_category: "need_input" } };
  const byCaptain = { trigger_id: CAPTAIN_SCHEDULE };
  const byReview = { trigger_id: REVIEW_SCHEDULE };
  const waiting = {
    claudeOne: [
      cloudSession("one1", "Website: the new page with our prices", 1, {
        ...working,
        ...byCaptain,
      }),
      // Quiet, but its tests go on, as Claude Code reports it.
      cloudSession("one2", "Website: every picture in a smaller file", 3, byCaptain),
    ],
    claudeTwo: [
      cloudSession("two2", "Shop: compare us with four rivals", 9, {
        ...working,
        ...shop,
        ...byReview,
      }),
      // Its chat starts a little later than this, and only what ended after that is listed there.
      cloudSession("two6", "Shop: the prices of all four rivals in one table", -1, {
        ...shop,
        ...byReview,
        summary: { status_category: "completed" },
      }),
      cloudSession("two7", "Shop: a search that finds product names", 6, {
        ...shop,
        trigger_id: SEARCH_SCHEDULE,
      }),
    ],
  };
  /** Each made-up account's cloud agents, as Claude Code lists them. */
  const sessions = {
    claudeOne: [
      cloudSession("one1", "Website: the new page with our prices", 1, {
        ...working,
        ...byCaptain,
      }),
      cloudSession("one2", "Website: every picture in a smaller file", 3, {
        ...working,
        ...byCaptain,
      }),
      cloudSession("one3", "Website: look for dead links", 6, {
        summary: { status_category: "waiting" },
      }),
      cloudSession("one4", "Website: which of the two pictures goes on top", 26, asks),
      cloudSession("one99", "Website: may I delete the old blog", 5 * 24 * 60, asks),
      cloudSession("one5", "Website: the page about us, in plain words", 40, {
        ...asks,
        ...byCaptain,
      }),
      ...Array.from({ length: 11 }, (_, index) =>
        cloudSession(
          `one${index + 6}`,
          `Website: check page ${index + 1} on a phone`,
          60 + index * 90,
          {
            ...(index % 3 === 0 ? {} : byCaptain),
            ...(index % 2 === 0 ? {} : { summary: { status_category: "completed" } }),
          },
        ),
      ),
    ],
    claudeTwo: [
      cloudSession("two1", "Shop: move the orders to the new table and keep every old link", 2, {
        ...working,
        ...shop,
        ...byCaptain,
      }),
      cloudSession("two2", "Shop: compare us with four rivals", 9, {
        ...working,
        ...shop,
        ...byReview,
      }),
      cloudSession("two3", "Shop: the letter to customers", 95, {
        ...asks,
        ...shop,
        ...byReview,
      }),
      cloudSession("two4", "Shop: read the reviews of last year", 300, {
        ...shop,
        ...byCaptain,
        summary: {
          status_category: "failed",
          status_detail: "You've hit your 5-hour limit · resets 12:20pm (UTC)",
        },
      }),
      cloudSession("two5", "Shop: count what is left in stock", 420, { ...shop, ...byCaptain }),
    ],
  };
  /** What the working ones wrote last, and how many minutes ago. */
  const lastWords = Object.fromEntries(
    (
      [
        ["one1", 1, "## The phone view\n\nThe three cards stand side by side."],
        [
          "one2",
          4,
          "212 of 640 pictures are done. The **large ones on the front page** come next, because they are most of what a visitor waits for, and after them I look at the old blog, where nobody has touched a picture since 2019 and many have no description yet.\n\nNothing is lost: the originals stay in `pictures/original`.",
        ],
        ["one3", 6, "Page 40 of 85."],
        [
          "two1",
          2,
          "All 18,200 orders are in the new table, and the numbers match. Now I check that each old link still opens its order.",
        ],
        ["two7", 6, "The search is built. Its tests take a while; I look at them when they end."],
        ["two6", -1, "The table is ready: 48 products, and we are cheaper in 31 of them."],
        ["two2", 12, "```sh\nnpm run compare\n```\n\nTwo of the four are cheaper."],
      ] as const
    ).map(([id, minutes, content]) => [
      `session_madeup${id}`,
      [
        {
          type: "assistant",
          uuid: `made-up-last-${id}`,
          timestamp: ago(minutes),
          message: { content: [{ type: "text", text: content }] },
        },
      ],
    ]),
  );
  const cloudEntry = (id: number, type: "user" | "assistant", content: string) => ({
    type,
    uuid: `made-up-${id}`,
    timestamp: ago(40 - id * 5),
    message: { content: type === "user" ? content : [{ type: "text", text: content }] },
  });
  const transcript = [
    cloudEntry(1, "user", "Make the new page with our prices. Three plans, billed by the month."),
    cloudEntry(2, "assistant", "I read the old page and start with the cards."),
    cloudEntry(3, "assistant", "The cards stand. Next is the phone view."),
    cloudEntry(
      4,
      "assistant",
      "**The page is ready to look at:** https://github.com/made-up/website/pull/12\n\n| Plan | Price |\n| --- | ---: |\n| Small | 9 |\n| Team | 29 |\n| Company | 99 |\n\n- Works on a phone and with the keyboard.\n- Not done: the yearly prices, because nobody gave them to me.",
    ),
  ];
  const listed =
    state === "waiting"
      ? waiting
      : state === "cloud-start"
        ? { claudeOne: [], claudeTwo: [] }
        : sessions;
  return { sessions: listed, transcript, lastWords };
};

/** A Claude Code that knows only its cloud sessions. */
const cloudClaude = Effect.fn("uiStates.cloudClaude")(function* (
  home: string,
  account: CloudAccount,
  state: StateName,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.join(home, account);
  const file = path.join(directory, "sessions.json");
  const launcher = writeFakeCli({
    directory,
    name: "claude",
    source: `
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import * as readline from "node:readline";
const file = ${encodeJson(file)};
const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (value) => fs.writeFileSync(file, JSON.stringify(value));
const cloud = process.argv.indexOf("--cloud");
const task = process.argv.find((arg) => arg.startsWith("--cloud="))?.slice("--cloud=".length);
const picture = (name) => ({ type: "image", source: { type: "base64", media_type: "image/webp", data: fs.readFileSync(${encodeJson(path.join(import.meta.dirname, "showcase/pages"))} + "/" + name + ".webp", "base64") } });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
if (process.argv.includes("--version")) {
  process.stdout.write("2.1.358 (Claude Code)\\n");
  process.exit(0);
}
// As Claude Code 2.1.358 prints it. The real one starts an agent only from a terminal, too.
if (task !== undefined) {
  const end = (code, ...lines) => {
    process.stdout.write(lines.map((line) => line + "\\r\\n").join(""));
    process.exit(code);
  };
  if (!process.stdout.isTTY) end(1, "Error: --cloud requires an interactive terminal.");
  if (/^trust/i.test(task)) {
    process.stdout.write("Trust this folder?\\r\\n❯ No, exit\\r\\n  Yes, I trust this folder\\r\\n");
    await pause(2 ** 30);
  }
  await pause(1_500);
  if (/^refuse/i.test(task)) end(1, "Error: Cloud sessions are disabled by your organization's policy. Contact your organization admin to enable them.");
  const state = read();
  const id = "session_started" + (state.sessions.length + 1);
  state.sessions.push({ id, task, started: Date.now(), repository: path.basename(process.cwd()) });
  write(state);
  end(
    0,
    "Created cloud session: " + task.replace(/\\s+/g, " "),
    "View: https://claude.ai/code/" + id + "?from=cli&m=0",
    "Resume with: claude --teleport " + id,
  );
}
// Copies the agent's conversation into a session of this computer, as the real one does.
const teleport = process.argv.indexOf("--teleport");
if (teleport >= 0) {
  const row = read().sessions.find((one) => one.id === process.argv[teleport + 1]);
  if (/^stuck/i.test(row.task)) {
    process.stderr.write("Couldn't load the history of cloud session " + row.id + "\\n");
    process.exit(1);
  }
  const session = crypto.randomUUID();
  const folder = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", process.cwd().replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  const entries = [
    ...wrote(row),
    { type: "user", uuid: "command", timestamp: new Date().toISOString(), message: { content: "<command-name>/usage</command-name>" } },
  ];
  fs.writeFileSync(
    path.join(folder, session + ".jsonl"),
    entries.map((entry) => JSON.stringify({ ...entry, sessionId: session, cwd: process.cwd(), message: { role: entry.type, model: "claude-opus-5-6", ...entry.message } }) + "\\n").join(""),
  );
  process.stdout.write(JSON.stringify({ is_error: false, session_id: session }));
  process.exit(0);
}
/** An agent that was started here is listed after some seconds, then works and writes. */
const live = (row) => {
  if (row.started === undefined) return [row];
  const age = Date.now() - row.started;
  if (age < 4_000) return [];
  const at = new Date().toISOString();
  return [{
    id: row.id,
    title: row.task.split("\\n", 1)[0].slice(0, 80),
    worker_status: age < 8_000 ? "pending" : "running",
    environment_kind: "anthropic_cloud",
    repository: { owner: "made-up", name: row.repository },
    current_branch: "claude/made-up-task",
    lifecycle_status: row.lifecycle_status ?? "active",
    created_at: new Date(row.started).toISOString(),
    updated_at: at,
    last_event_at: at,
  }];
};
function wrote(row) { return [
  [-1, "user", row.task],
  [7_000, "user", [{ type: "tool_result", tool_use_id: "shot", content: [picture("checkout-before"), picture("checkout-after")] }]],
  [8_000, "assistant", "I read the project first, then I make the change."],
  [40_000, "assistant", "The change is there. Now I run the tests."],
].filter(([after]) => Date.now() - row.started > after).map(([after, type, content]) => ({
  type,
  uuid: row.id + "-" + after,
  timestamp: new Date(row.started + after).toISOString(),
  message: { content },
})); }
if (cloud >= 0) {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  const state = read();
  state.sent.push({ type: "user", uuid: "sent-" + state.sent.length, timestamp: new Date().toISOString(), message: { content: text } });
  write(state);
  process.stdout.write(JSON.stringify({ ok: true, session_id: process.argv[cloud + 1] }));
  process.exit(0);
}
const answer = (request) => {
  const state = read();
  if (request.subtype === "initialize") {
    return { commands: [], agents: [], models: [], output_style: "default", available_output_styles: [], account: { email: ${encodeJson(`${account}@example.invalid`)}, subscriptionType: "max", tokenSource: "claude.ai" } };
  }
  if (request.subtype === "mcp_set_servers") return { added: Object.keys(request.servers), removed: [], errors: {} };
  if (request.subtype === "mcp_status") return { mcpServers: [] };
  if (request.subtype === "list_cloud_sessions") {
    const sessions = request.only_runs ? state.sessions.flatMap(live) : [];
    return { status: "ok", truncated: ${account === "claudeOne"}, sessions: sessions.filter((row) => (row.lifecycle_status === "archived") === (request.only_archived === true)) };
  }
  const started = state.sessions.find((row) => row.id === request.session_id && row.started);
  if (request.subtype === "get_cloud_session_transcript" && started) return { status: "ok", entries: [...wrote(started), ...state.sent] };
  if (request.subtype === "get_cloud_session_transcript") return { status: "ok", entries: [...state.transcript, ...(state.lastWords[request.session_id] ?? []), ...state.sent] };
  if (request.subtype === "update_cloud_session") {
    const row = state.sessions.find((one) => one.id === request.session_id);
    row.lifecycle_status = request.action === "archive" ? "archived" : "active";
    write(state);
    return { status: "ok" };
  }
};
const lines = readline.createInterface({ input: process.stdin });
const session = process.argv.find((arg) => arg.startsWith("--resume="))?.slice("--resume=".length);
const emit = (message) => process.stdout.write(JSON.stringify({ ...message, uuid: crypto.randomUUID(), session_id: session }) + "\\n");
const usage = { input_tokens: 9_000, output_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
lines.on("line", (line) => {
  const { type, request_id, request, uuid } = JSON.parse(line);
  if (type === "user") {
    const text = "I go on here, on the branch " + execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim() + ".";
    emit({ type: "system", subtype: "init", cwd: process.cwd(), model: "claude-opus-5-6", tools: [], mcp_servers: [], permissionMode: "default", slash_commands: [], apiKeySource: "none", claude_code_version: "2.1.358" });
    emit({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_" + crypto.randomUUID(), type: "message", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text }], stop_reason: null, stop_sequence: null, usage } });
    emit({ type: "result", subtype: "success", is_error: false, result: text, terminal_reason: "completed", duration_ms: 1, duration_api_ms: 1, num_turns: 1, stop_reason: "end_turn", total_cost_usd: 0, usage, modelUsage: {}, permission_denials: [], user_message_uuid: uuid });
  }
  if (type !== "control_request") return;
  const response = answer(request) ?? (request.subtype.includes("cloud") ? undefined : {});
  process.stdout.write(JSON.stringify({ type: "control_response", response: response === undefined ? { subtype: "error", request_id, error: "made up" } : { subtype: "success", request_id, response } }) + "\\n");
});
lines.on("close", () => process.exit(0));
`,
  });
  const cloud = madeUpCloud(yield* DateTime.now, state);
  yield* fs.writeFileString(
    file,
    encodeJson({ ...cloud, sessions: cloud.sessions[account], sent: [] }),
  );
  if ((yield* HostProcess.Platform) === "win32") {
    // As npm writes it: the server finds the script behind it for what cannot start a launcher.
    yield* fs.writeFileString(
      launcher,
      '@echo off\r\nSET "dp0=%~dp0"\r\nSET "_prog=node"\r\n"%_prog%"  "%dp0%\\claude-stub.mjs" %*\r\n',
    );
  }
  return launcher;
});

/** The stand-in agents, as entries of the settings file under `providerInstances`. */
export const providerInstances = Effect.fn("uiStates.providerInstances")(function* (
  home: string,
  state: StateName,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const agent = path.resolve(import.meta.dirname, "../../apps/server/scripts/dev-replay-agent.ts");
  const cloud = state === "cloud" || state === "cloud-start" || state === "waiting";
  const unanswered = state === "setup" || state === "two-accounts";
  const scenarios = [];
  for (const [id, recording] of Object.entries(RECORDINGS)) {
    const file = path.join(home, `${id}.ndjson`);
    yield* fs.writeFileString(file, recording);
    scenarios.push({ id, name: id, file: (yield* path.toFileUrl(file)).href });
  }
  const madeUp = writeFakeCli({
    directory: path.join(home, "bin"),
    // The adapter reads limit errors of a local agent only when it has this name.
    name: "vibe",
    env: { CONCORDIA_DEV_REPLAY_MAX_DELAY_MS: "0" },
    source: [
      `const { runAgent } = await import(${encodeJson((yield* path.toFileUrl(agent)).href)});`,
      `runAgent(${encodeJson(scenarios)});`,
    ].join("\n"),
  });
  const local = (displayName: string, commandPath: string, commandArgs: ReadonlyArray<string>) => ({
    displayName,
    driver: "acpRegistry",
    config: { source: "local", commandPath, commandArgs },
  });
  const claude = Effect.fnUntraced(function* (account: CloudAccount, displayName: string) {
    return {
      displayName,
      driver: "claudeAgent",
      enabled: true,
      ...(cloud ? { usageAccess: "allowed" } : {}),
      config: {
        binaryPath: yield* cloudClaude(home, account, state),
        homePath: path.join(home, account),
      },
    };
  });
  return {
    ...(cloud || unanswered
      ? {
          claudeOne: yield* claude("claudeOne", "Claude one"),
          claudeTwo: yield* claude("claudeTwo", "Claude two"),
        }
      : {}),
    devReplay: local("Replay (dev)", yield* HostProcess.ExecutablePath, [agent]),
    // A new install has no agent that is ready.
    ...(state === "empty" || state === "setup"
      ? {}
      : {
          madeUp:
            (yield* HostProcess.Platform) === "win32"
              ? // Its .cmd launcher hangs there.
                local("Made up", yield* HostProcess.ExecutablePath, [
                  path.join(home, "bin", "vibe-stub.mjs"),
                ])
              : local("Made up", madeUp, []),
        }),
    ...(state === "waiting"
      ? { madeUpBackground: local("Made up, with commands", madeUp, ["--acp-v2"]) }
      : {}),
  };
});

/** `load` is what the programs below use of their share when the computer is strained. */
const MADE_UP_COMPUTERS: Partial<Record<StateName, MadeUpComputer>> = {
  computer: { busy: 1, load: 1, pressure: 80, memoryGb: 11.8, freeMemoryGb: 1.02 },
  "computer-calm": { busy: 0.18, load: 0.25, pressure: 0, memoryGb: 11.8, freeMemoryGb: 4.9 },
  // Busy with the chats' work, and still fine.
  showcase: { busy: 0.64, load: 1, pressure: 2, memoryGb: 31.2, freeMemoryGb: 13.7 },
};
const MADE_UP_CPUS = 8;
interface MadeUpComputer {
  readonly busy: number;
  readonly load: number;
  readonly pressure: number;
  readonly memoryGb: number;
  readonly freeMemoryGb: number;
}

/**
 * Stands in for the program that lists what runs on the computer, and for the computer's own
 * counters. The agents in its list are the real stand-in agents, so that the server finds their
 * chats; all else is made up.
 */
export const computerMonitor = Effect.fn("uiStates.computerMonitor")(function* (
  home: string,
  state: StateName,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const computer = MADE_UP_COMPUTERS[state];
  // It finds the agents with `ps`.
  if (computer === undefined || (yield* HostProcess.Platform) === "win32") return undefined;
  const showcase = state === "showcase";
  const monitor = writeFakeCli({
    directory: path.join(home, "monitor"),
    name: "t3-resource-monitor",
    source: `
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as readline from "node:readline";
const MB = 1024 * 1024;
const CPUS = ${MADE_UP_CPUS};
const LOAD = ${computer.load};
const started = Date.now() - 60_000;
const send = (event) => process.stdout.write(JSON.stringify({ version: 3, ...event }) + "\\n");
// Each chat's agent and its commands, as [what they do, percent of the computer, memory in MB].
const work = [
  [[undefined, 2, 180], ["tests", 12, 260]],
  [[undefined, 3, 190]],
  [[undefined, 1.1, 120]],
  [[undefined, 0.3, 60]],
  [[undefined, 0, 40]],
];
// The showcase's programs leave a file with what they do; the others are known by their order.
const showcase = ${showcase ? encodeJson(yield* showcaseHome(home)) : "undefined"};
const doing = { tests: [["tests", 17, 940], ["tests", 7, 610]], build: [["build", 14, 1900]] };
const activityOf = (pid) => {
  try { return fs.readFileSync(showcase + "/" + pid + ".activity", "utf8"); } catch { return undefined; }
};
const workOf = (pid) =>
  showcase === undefined
    ? (work[seen.indexOf(pid)] ?? [])
    : [[undefined, 0.1, 210], ...(doing[activityOf(pid)] ?? [])];
const others = showcase !== undefined ? [["chrome", 6, 2300], ["code", 3, 1200], ["docker", 2, 900], ["slack", 0.4, 420]] : [["SearchIndexer", 12, 310], ["svchost", 7, 1450], ["chrome", 0.6, 2100], ["code", 0.3, 980], ["MsMpEng", 0.4, 240], ["slack", 0, 60]];
let root = 0;
// Agents in the order they started; one that ended keeps its place, so no chat gets another's work.
const seen = [];
const usage = () => {
  const now = Date.now();
  const row = (pid, ppid, name, percent, memory, more = {}) => ({
    pid, ppid, name, startTimeMs: started, cpuTimeMs: Math.round((now - started) * CPUS * LOAD * percent / 100), memoryBytes: memory * MB, ...more,
  });
  const running = execFileSync("ps", ["-A", "-o", "pid=,ppid=,args="], { encoding: "utf8" })
    .split("\\n")
    .map((line) => line.trim().split(/\\s+/))
    .map(([pid, ppid, ...args]) => ({ pid: Number(pid), ppid: Number(ppid), args: args.join(" ") }));
  // The server starts agents through a helper process of its own.
  const helpers = running.filter(({ ppid }) => ppid === root).map(({ pid }) => pid);
  const agents = running
    .filter(({ ppid, args }) => helpers.includes(ppid) && args.includes(showcase ?? "dev-replay-agent"))
    .map(({ pid }) => pid)
    .toSorted((left, right) => left - right);
  seen.push(...agents.filter((pid) => !seen.includes(pid)));
  const tracked = { tracked: true };
  return [
    row(root, 1, "node", showcase === undefined ? 16 : 8, 820, tracked),
    ...agents.flatMap((pid) =>
      workOf(pid).map(([activity, percent, memory], at) =>
        at === 0
          ? row(pid, root, "node", percent, memory, tracked)
          : row(9_000_000 + seen.indexOf(pid) * 10 + at, pid, "node", percent, memory, { ...tracked, activity }),
      ),
    ),
    ...others.map(([name, percent, memory], index) => row(9_100_000 + index, 1, name, percent, memory)),
  ];
};
send({
  type: "hello", sidecarVersion: "made-up", sidecarPid: process.pid, platform: process.platform, arch: process.arch,
  capabilities: { cumulativeCpuTime: true, currentCpuPercent: true, residentMemory: true, virtualMemory: true, ioBytes: true, processStartTime: true, processTree: true, processUsage: true },
});
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { type, requestId, rootPid } = JSON.parse(line);
  if (type === "configure") root = rootPid;
  if (type === "shutdown") process.exit(0);
  if (type === "processUsage") send({ type, requestId, sampledAtUnixMs: Date.now(), processes: usage() });
  if (type === "processTable") send({ type, requestId, processes: [] });
}).on("close", () => process.exit(0));
`,
  });
  const counters = path.join(home, "monitor", "counters.mjs");
  yield* fs.writeFileString(
    counters,
    `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
const { cpus, memoryGb: totalMemoryGb, freeMemoryGb, busy, pressure } = ${encodeJson({ ...computer, cpus: MADE_UP_CPUS })};
const bytes = (gb) => Math.round(gb * 1024 ** 3);
os.cpus = () =>
  Array.from({ length: cpus }, () => ({
    model: "Made up", speed: 0, times: { user: Date.now() * busy, nice: 0, sys: 0, idle: Date.now() * (1 - busy), irq: 0 },
  }));
os.totalmem = () => bytes(totalMemoryGb);
os.freemem = () => bytes(freeMemoryGb);
os.loadavg = () => Array(3).fill(busy === 1 ? cpus * 4 : cpus * busy);
os.availableParallelism = () => cpus;
const files = {
  "/proc/meminfo": "MemAvailable: " + Math.round(bytes(freeMemoryGb) / 1024) + " kB\\n",
  "/proc/pressure/cpu": "some avg10=N avg60=N avg300=N total=1\\n".replaceAll("N", pressure.toFixed(2)),
  // Without these the server counts os.cpus() and all of the memory.
  "/proc/self/status": "",
  "/proc/self/cgroup": "",
};
const readFile = fs.readFile;
fs.readFile = (file, options, done) =>
  Object.hasOwn(files, file)
    ? process.nextTick(done, null, Buffer.from(files[file]))
    : readFile(file, options, done);
syncBuiltinESMExports();
`,
  );
  return { monitor, counters };
});

const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());

/** Gives the entries of a board their ages. No command can: the server dates what it writes. */
const dateBoardBack = (input: {
  readonly database: string;
  readonly threadId: ThreadId;
  readonly ages: ReadonlyArray<number>;
  readonly now: DateTime.Utc;
}) =>
  Effect.sync(() => {
    using db = new NodeSqlite.DatabaseSync(input.database, { timeout: 5_000 });
    const change = db.prepare(`
      UPDATE orchestration_v2_projection_board_entries
      SET sorted_at = $at,
        payload_json = json_replace(payload_json, '$.createdAt', $at, '$.answer.at', $at,
          '$.removedAt', $at, '$.earlier[0].at', $at)
      WHERE thread_id = $threadId AND entry_id = $id
    `);
    for (const [index, minutes] of input.ages.entries()) {
      const at = DateTime.formatIso(DateTime.subtract(input.now, { minutes }));
      change.run({ $at: at, $threadId: input.threadId, $id: String(index + 1) });
    }
  });

/** Where the made-up cloud agents put their work. */
const CLOUD_BRANCH = "claude/made-up-task";

/** Makes a state on a started app and returns its first chat, if it has one. */
export const makeState = Effect.fn("uiStates.makeState")(function* (input: {
  readonly state: StateName;
  readonly origin: string;
  /** Proves a signed-in session to the server's WebSocket. */
  readonly ticket: string;
  /** Holds the project's folder. */
  readonly folder: string;
  /** Gives the first project a repository on the made-up GitHub. */
  readonly putOnGitHub?: FakeGitHub["setupProject"];
  /** The proxy behind which the projects of `cloud-start` have their remotes. */
  readonly remotes?: string;
}) {
  const { chats }: State = STATES[input.state];
  if (chats === null) return undefined;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const attachments = path.join(input.folder, "data", "userdata", "attachments");
  if (chats.some((chat) => chat.recording === "showed" || chat.recording === "explanation")) {
    yield* fs.makeDirectory(attachments, { recursive: true });
    for (const [id, content] of Object.entries(ATTACHMENTS)) {
      const extension = id.slice(id.lastIndexOf("-") + 1);
      yield* fs.writeFileString(path.join(attachments, `${id}.${extension}`), content);
    }
  }
  const client = yield* connectRpc(input.origin, input.ticket);
  const makeProject = Effect.fn("uiStates.makeProject")(function* (title: string) {
    const workspace = path.join(input.folder, title);
    yield* fs.makeDirectory(path.join(workspace, "src"), { recursive: true });
    yield* fs.writeFileString(path.join(workspace, "README.md"), "# Demo project\n");
    yield* fs.writeFileString(
      path.join(workspace, "src/math.ts"),
      "export const sum = (a: number, b: number) => a + b;\n",
    );
    if (input.state === "skills") {
      for (const [file, content] of Object.entries(SKILL_FILES)) {
        yield* fs.makeDirectory(path.dirname(path.join(workspace, file)), { recursive: true });
        yield* fs.writeFileString(path.join(workspace, file), content);
      }
    }
    const git = (args: ReadonlyArray<string>) => run("git", args, { cwd: workspace });
    yield* git(["init", "--quiet", "--initial-branch=main"]);
    for (const name of input.state === "showcase" ? (SHOWCASE_PICTURES[title] ?? []) : []) {
      yield* fs.makeDirectory(path.join(workspace, "pictures"), { recursive: true });
      yield* fs.copyFile(
        path.join(import.meta.dirname, "showcase/pages", `${name}.webp`),
        path.join(workspace, "pictures", `${name}.webp`),
      );
    }
    yield* git(["add", "--all"]);
    const author = ["-c", "user.name=Demo", "-c", "user.email=demo@example.invalid"];
    yield* git([...author, "commit", "--quiet", "--no-gpg-sign", "--message", "Initial commit"]);

    if (input.putOnGitHub !== undefined) {
      yield* title === "demo-project"
        ? input.putOnGitHub(workspace)
        : git(["remote", "add", "origin", "https://gitlab.com/made-up/website.git"]);
    }

    if (input.state === "cloud-start") {
      const bare = path.join(input.folder, "remotes/made-up", `${title}.git`);
      yield* git(["switch", "--quiet", "--create", CLOUD_BRANCH]);
      yield* fs.writeFileString(path.join(workspace, "team.md"), "# Our team\n");
      yield* git(["add", "--all"]);
      yield* git([...author, "commit", "--quiet", "--no-gpg-sign", "--message", "Add the team"]);
      yield* git(["switch", "--quiet", "main"]);
      yield* git(["clone", "--quiet", "--bare", workspace, bare]);
      yield* git(["--git-dir", bare, "update-server-info"]);
      yield* git(["branch", "--quiet", "-D", CLOUD_BRANCH]);
      yield* git(["remote", "add", "origin", `http://github.com/made-up/${title}.git`]);
      // Nothing is asked of the real GitHub.
      yield* git(["config", "http.proxy", input.remotes ?? "http://127.0.0.1:9"]);
      yield* git(["fetch", "--quiet", "origin"]);
      yield* git(["branch", "--quiet", "--set-upstream-to", "origin/main"]);
      if (title === "website") {
        yield* fs.writeFileString(path.join(workspace, "prices.md"), "# Prices\n");
        yield* git(["add", "--all"]);
        yield* git([...author, "commit", "--quiet", "--no-gpg-sign", "--message", "Add prices"]);
        yield* fs.writeFileString(path.join(workspace, "README.md"), "# Our website\n");
        yield* fs.writeFileString(path.join(workspace, "about.md"), "# About us\n");
      }
    }

    // After the commit and ignored, as such folders often are.
    if (chats.some((chat) => chat.recording === "wrote" && chat.project === title)) {
      yield* fs.writeFileString(path.join(workspace, ".git/info/exclude"), "_notes/\n");
      for (const [file, content] of Object.entries(WRITTEN)) {
        yield* fs.makeDirectory(path.dirname(path.join(workspace, file)), { recursive: true });
        yield* fs.writeFileString(path.join(workspace, file), content);
      }
    }
    return yield* client["projects.mutate"]({
      type: "project.create",
      commandId: CommandId.make(yield* uuid),
      projectId: ProjectId.make(yield* uuid),
      title,
      workspaceRoot: workspace,
    });
  });
  const projects = new Map<string, ProjectId>();
  const titles = chats.map((chat) => chat.project ?? "demo-project");
  if (input.state === "cloud-start") titles.push("shop", "website");
  if (titles.length === 0) titles.push("demo-project");
  if (input.putOnGitHub !== undefined) titles.push("website");
  for (const title of new Set(titles)) {
    projects.set(title, (yield* makeProject(title)).id);
  }
  if (input.putOnGitHub !== undefined) {
    const issueDecisions = { enabled: true, label: ISSUE_LABEL };
    yield* client["server.updateSettings"]({
      patch: {
        projectSettingsOverrides: Object.fromEntries(
          [...projects.values()].map((id) => [id, { issueDecisions }]),
        ),
      },
    });
  }
  const launch = Effect.fn("uiStates.launch")(function* (chat: Chat) {
    const { threadId } = yield* client["orchestration.launchThread"]({
      commandId: CommandId.make(yield* uuid),
      projectId: projects.get(chat.project ?? "demo-project")!,
      title: chat.title,
      modelSelection: {
        instanceId: ProviderInstanceId.make(chat.instance),
        model: chat.recording,
      },
      runtimeMode: chat.fullAccess === true ? "full-access" : "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: { text: chat.messages?.[0]?.user ?? chat.title, attachments: [] },
    }).pipe(
      // The stand-in agents advertise their recordings a moment after the server starts.
      Effect.retry({
        schedule: Schedule.spaced("250 millis"),
        times: 60,
        while: (error) => String(error.message).includes("not advertised"),
      }),
    );
    return threadId;
  });
  const runIds = new Map<ThreadId, OrchestrationV2ThreadShell["latestRunId"]>();
  /** Until each of these chats looks as it should. */
  const waitFor = Effect.fn("uiStates.waitFor")(function* (pending: Map<ThreadId, Reached>) {
    if (pending.size === 0) return;
    const last = new Map<ThreadId, string>();
    yield* client["orchestration.subscribeShell"]({}).pipe(
      Stream.takeUntil((item) => {
        const threads =
          item.kind === "snapshot"
            ? item.snapshot.threads
            : item.kind === "thread.updated"
              ? [item.thread]
              : [];
        for (const thread of threads) {
          runIds.set(thread.id, thread.latestRunId);
          last.set(thread.id, `${thread.title}: ${thread.status}`);
          if (pending.get(thread.id)?.(thread) === true) pending.delete(thread.id);
        }
        return pending.size === 0;
      }),
      Stream.runDrain,
      Effect.timeout("30 seconds"),
      Effect.tapError(() =>
        Console.error(
          `Chats that did not get there: ${[...pending.keys()].map((id) => last.get(id)).join("; ")}`,
        ),
      ),
    );
  });
  const look = Effect.fn("uiStates.look")(function* (threadId: ThreadId) {
    yield* client["orchestration.dispatchCommand"]({
      type: "thread.visit",
      commandId: CommandId.make(yield* uuid),
      threadId,
      visitedAt: DateTime.formatIso(yield* DateTime.now),
      opened: true,
    });
  });
  const send = Effect.fn("uiStates.send")(function* (
    threadId: ThreadId,
    { user, before }: NonNullable<Chat["messages"]>[number],
  ) {
    if (before === "looked") yield* look(threadId);
    else if (before !== undefined) {
      yield* client["orchestration.dispatchCommand"]({
        type: "thread.metadata.update",
        commandId: CommandId.make(yield* uuid),
        threadId,
        accountRouting: { stay: true },
      });
    }
    yield* client["orchestration.dispatchCommand"]({
      type: "message.dispatch",
      commandId: CommandId.make(yield* uuid),
      threadId,
      messageId: MessageId.make(yield* uuid),
      text: user,
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
  });
  const play = Effect.fn("uiStates.play")(function* (chat: Chat) {
    const threadId = yield* launch(chat);
    let answered: OrchestrationV2ThreadShell["latestRunId"] = null;
    for (const message of chat.messages?.slice(1) ?? []) {
      const before = answered;
      yield* waitFor(
        new Map([[threadId, (thread) => finished(thread) && thread.latestRunId !== before]]),
      );
      answered = runIds.get(threadId) ?? null;
      yield* send(threadId, message);
    }
    return threadId;
  });
  const threadIds = yield* Effect.forEach(chats, play, {
    // The made-up programs find their chat by the order in which the agents started.
    concurrency: input.state === "showcase" ? 10 : MADE_UP_COMPUTERS[input.state] ? 1 : 4,
  });
  yield* waitFor(
    new Map(threadIds.map((threadId, index) => [threadId, chats[index]!.reached] as const)),
  );
  for (const [index, threadId] of threadIds.entries()) {
    if (chats[index]!.seen) yield* look(threadId);
    const runId = runIds.get(threadId);
    const board = chats[index]!.board;
    if (board === undefined) continue;
    for (const entries of board.writes) {
      yield* client["orchestration.dispatchCommand"]({
        type: "thread.board.write",
        commandId: CommandId.make(yield* uuid),
        threadId,
        entries: entries.map((entry) => (runId ? { ...entry, runId } : entry)),
      });
    }
    yield* dateBoardBack({
      database: path.join(input.folder, "data", "userdata", "statev2.sqlite"),
      threadId,
      ages: board.ages,
      now: yield* DateTime.now,
    });
  }
  return threadIds[0];
}, Effect.scoped);
