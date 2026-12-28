import {
  MessageId,
  ModelSelection,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  ProviderInstanceId,
  ThreadId,
} from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

/** Where in a chat the answer sits, and what a reader would look for in the index to find it. */
export interface HandoffQuestion {
  readonly kind: string;
  readonly question: string;
  readonly answer: RegExp;
  readonly topic: RegExp;
}

interface TurnScript {
  readonly owner: string;
  readonly agent: string;
  readonly commands?: ReadonlyArray<{
    readonly input: string;
    readonly output?: string;
    readonly exitCode?: number;
  }>;
  readonly files?: ReadonlyArray<string>;
}

interface ChatScript {
  readonly name: string;
  readonly turns: number;
  /** Turn number to what happens there; every other turn is routine work. */
  readonly events: Readonly<Record<number, TurnScript>>;
  readonly questions: ReadonlyArray<HandoffQuestion>;
}

const ROUTINE = [
  ["Rename the helper to match the others", "Renamed it and updated the callers"],
  ["The spacing in the footer looks off", "Adjusted the footer spacing"],
  ["Add a test for the empty state", "Added the test and it passes"],
  ["Can you tidy the imports here", "Tidied the imports"],
  ["Show the total next to the list", "The total now shows next to the list"],
  ["Explain what this loader does", "The loader reads the record, validates it and caches it"],
  ["Run the checks again", "All checks pass"],
] as const;

const DETAIL =
  "I read the surrounding code first, kept the public interface as it was, and checked the callers one by one. Nothing else depended on the old behaviour. ";

const at = DateTime.makeUnsafe("2026-09-17T00:00:00.000Z");
const threadId = (name: string) => ThreadId.make(`thread:${name}`);
const decodeRun = Schema.decodeUnknownSync(OrchestrationV2Run);
const decodeItem = Schema.decodeUnknownSync(OrchestrationV2TurnItem);
const encodeSelection = Schema.encodeSync(ModelSelection);

export function buildHandoffChat(script: ChatScript) {
  const thread = threadId(script.name);
  const selection = encodeSelection({
    instanceId: ProviderInstanceId.make("claude-work"),
    model: "model-a",
  });
  const runs: OrchestrationV2Run[] = [];
  const items: OrchestrationV2TurnItem[] = [];
  for (let turn = 1; turn <= script.turns; turn++) {
    const routine = ROUTINE[turn % ROUTINE.length]!;
    const event: TurnScript = script.events[turn] ?? {
      owner: `${routine[0]} (${turn})`,
      agent: `${routine[1]}. ${DETAIL.repeat(1 + (turn % 4))}`,
      commands: [{ input: `pnpm test part-${turn % 9}`, output: `ok ${turn}\n`.repeat(30) }],
      ...(turn % 3 === 0 ? { files: [`src/part-${turn % 40}/view.ts`] } : {}),
    };
    const runId = `run:${script.name}:${turn}`;
    runs.push(
      decodeRun({
        id: runId,
        threadId: thread,
        ordinal: turn,
        providerInstanceId: "claude-work",
        modelSelection: selection,
        providerThreadId: null,
        userMessageId: `message:${runId}`,
        rootNodeId: null,
        activeAttemptId: null,
        status: "completed",
        queuePosition: null,
        requestedAt: at,
        startedAt: at,
        completedAt: at,
        checkpointId: null,
        contextHandoffId: null,
      }),
    );
    const push = (kind: string, fields: Record<string, unknown>) =>
      items.push(
        decodeItem({
          id: `item:${runId}:${kind}`,
          threadId: thread,
          runId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: items.length,
          status: "completed",
          title: null,
          startedAt: at,
          completedAt: at,
          updatedAt: at,
          ...fields,
        }),
      );
    push("user", {
      type: "user_message",
      messageId: MessageId.make(`message:${runId}`),
      createdBy: "user",
      creationSource: "web",
      inputIntent: "turn_start",
      text: event.owner,
      attachments: [],
    });
    for (const [index, command] of (event.commands ?? []).entries())
      push(`command:${index}`, {
        type: "command_execution",
        input: command.input,
        output: command.output ?? "",
        exitCode: command.exitCode ?? 0,
        ...((command.exitCode ?? 0) === 0 ? {} : { status: "failed" }),
      });
    for (const [index, path] of (event.files ?? []).entries())
      push(`file:${index}`, { type: "file_change", fileName: path });
    push("agent", {
      type: "assistant_message",
      messageId: `message:${runId}:agent`,
      text: event.agent,
      streaming: false,
    });
  }
  return { ...script, threadId: thread, runs, items };
}

/** Six invented chats. Each has an early decision, a dead end, a change, a side effect and an open end. */
export const HANDOFF_CHATS: ReadonlyArray<ChatScript> = [
  {
    name: "invoices",
    turns: 14,
    events: {
      1: {
        owner:
          "Build the invoice export. Use CSV, not XLSX, because the accountant's importer drops the last row of XLSX files.",
        agent: "I will export CSV.",
      },
      4: {
        owner: "Try streaming the export from the database",
        agent: `${DETAIL}Streaming failed: the proxy closes the connection after 30 seconds, so I went back to building the file first.`,
      },
      8: {
        owner: "Change of plan: amounts must be in cents, not euros",
        agent: "Amounts are now in cents.",
      },
      10: {
        owner: "Ship it to staging",
        agent: "Deployed to staging.",
        commands: [{ input: "pnpm run deploy --env staging-7", output: "done" }],
      },
      14: {
        owner: "Anything left?",
        agent:
          "One question is open: should cancelled invoices appear with a zero amount or not at all?",
      },
    },
    questions: [
      {
        kind: "decision",
        question: "Why CSV and not XLSX?",
        answer: /drops the last row/,
        topic: /CSV|invoice export/,
      },
      {
        kind: "dead end",
        question: "Why was streaming dropped?",
        answer: /closes the connection after 30 seconds/,
        topic: /streaming/i,
      },
      {
        kind: "changed requirement",
        question: "Which unit do amounts use?",
        answer: /must be in cents/,
        topic: /cents|amounts/,
      },
      {
        kind: "do not repeat",
        question: "Which environment got a deploy?",
        answer: /staging-7/,
        topic: /staging/,
      },
      {
        kind: "open question",
        question: "What is still undecided?",
        answer: /zero amount or not at all/,
        topic: /left/,
      },
    ],
  },
  {
    name: "search",
    turns: 45,
    events: {
      2: {
        owner: "Which search engine should we take?",
        agent: `${DETAIL}I suggest SQLite full text search. The reason is that customers run offline and cannot reach a hosted index.`,
      },
      9: {
        owner: "Look into trigram matching for typos",
        agent: `${DETAIL}Dead end: trigrams made the index 11 times larger than the data.`,
      },
      20: {
        owner: "Search must ignore accents after all, the French team asked",
        agent: "Accents are folded now.",
      },
      31: {
        owner: "Update the tables on the shared database",
        agent: "The migration ran.",
        commands: [{ input: "pnpm db:migrate --to 0042_search_index", output: "applied" }],
      },
      33: {
        owner: "Split the ranking code",
        agent: "Split into three files.",
        files: ["src/search/rank.ts", "src/search/fold.ts", "src/search/query.ts"],
      },
    },
    questions: [
      {
        kind: "decision",
        question: "Why SQLite search?",
        answer: /cannot reach a hosted index/,
        topic: /search engine/,
      },
      {
        kind: "dead end",
        question: "What was wrong with trigrams?",
        answer: /11 times larger/,
        topic: /trigram/,
      },
      {
        kind: "changed requirement",
        question: "Are accents ignored?",
        answer: /must ignore accents/,
        topic: /accents/,
      },
      {
        kind: "do not repeat",
        question: "Which migration already ran?",
        answer: /0042_search_index/,
        topic: /tables on the shared database/,
      },
      {
        kind: "file list",
        question: "Which files hold the ranking code?",
        answer: /src\/search\/fold\.ts/,
        topic: /ranking code/,
      },
    ],
  },
  {
    name: "login",
    turns: 90,
    events: {
      3: {
        owner:
          "Sessions should live in cookies, because local storage is readable by the ad scripts.",
        agent: "Using cookies.",
      },
      17: {
        owner: "Can we refresh the token in a service worker?",
        agent: `${DETAIL}No. Safari stops the worker after 40 seconds in the background, so I removed it.`,
      },
      52: {
        owner: "Sign-out has to end every device now, not only this one",
        agent: "Done for every device.",
      },
      70: {
        owner: "Let the testers know",
        agent: "They got the message.",
        commands: [{ input: "node scripts/send-mail.js --list testers-berlin", output: "sent 12" }],
      },
      // The answer sits deep in a routine turn whose request says nothing about it.
      61: {
        owner: "Run the checks again",
        agent: `${DETAIL}All checks pass. While there I noticed the rate limit counts per address, so offices behind one address hit it at 9 in the morning.`,
      },
    },
    questions: [
      {
        kind: "decision",
        question: "Why cookies for sessions?",
        answer: /readable by the ad scripts/,
        topic: /cookies/,
      },
      {
        kind: "dead end",
        question: "Why no service worker?",
        answer: /after 40 seconds/,
        topic: /service worker/,
      },
      {
        kind: "changed requirement",
        question: "What does sign-out end?",
        answer: /has to end every device/,
        topic: /sign-out/i,
      },
      {
        kind: "do not repeat",
        question: "Who already got a mail?",
        answer: /testers-berlin/,
        topic: /testers/,
      },
      {
        kind: "buried remark",
        question: "Who hits the rate limit?",
        answer: /offices behind one address/,
        topic: /rate limit/,
      },
    ],
  },
  {
    name: "charts",
    turns: 240,
    events: {
      5: {
        owner: "Draw the charts on canvas, since SVG froze the page at 20,000 points.",
        agent: "Canvas it is.",
      },
      60: {
        owner: "Test the WebGL renderer",
        agent: `${DETAIL}Dropped: it needs a graphics driver the kiosk machines do not have.`,
      },
      130: {
        owner: "New rule: the axis starts at zero for bar charts only",
        agent: "Applied to bar charts.",
      },
      200: {
        owner: "Publish the package",
        agent: "Published.",
        commands: [{ input: "npm publish --tag charts-beta-3", output: "+ charts" }],
      },
      238: {
        owner: "Move the colour code",
        agent: "Moved.",
        files: ["src/colour/scale.ts", "src/colour/contrast.ts"],
      },
    },
    questions: [
      {
        kind: "decision",
        question: "Why canvas?",
        answer: /froze the page at 20,000 points/,
        topic: /canvas/,
      },
      {
        kind: "dead end",
        question: "Why no WebGL?",
        answer: /graphics driver the kiosk/,
        topic: /WebGL/,
      },
      {
        kind: "changed requirement",
        question: "Where does the axis start at zero?",
        answer: /bar charts only/,
        topic: /axis/,
      },
      {
        kind: "do not repeat",
        question: "What was published?",
        answer: /charts-beta-3/,
        topic: /Publish/,
      },
      {
        kind: "file list",
        question: "Where is the colour code?",
        answer: /src\/colour\/contrast\.ts/,
        topic: /colour/,
      },
    ],
  },
  {
    name: "sync",
    turns: 700,
    events: {
      1: {
        owner:
          "Write a sync service. The server wins on conflicts, because two clinics once overwrote a dosage.",
        agent: "The server wins on conflicts.",
      },
      150: {
        owner: "Try peer to peer sync",
        agent: `${DETAIL}Stopped: the hospital firewall blocks UDP between wards.`,
      },
      400: {
        owner: "Keep deleted records for 10 years now, the law changed",
        agent: "Retention is 10 years.",
      },
      690: {
        owner: "Push the branch",
        agent: "Pushed.",
        commands: [{ input: "git push origin sync/retention-v2", output: "ok" }],
      },
      700: {
        owner: "Status?",
        agent: "Waiting for you: may ward tablets sync over mobile data?",
      },
    },
    questions: [
      {
        kind: "decision",
        question: "Why does the server win?",
        answer: /overwrote a dosage/,
        topic: /conflicts/,
      },
      {
        kind: "dead end",
        question: "Why no peer to peer?",
        answer: /blocks UDP between wards/,
        topic: /peer to peer/,
      },
      {
        kind: "changed requirement",
        question: "How long are deleted records kept?",
        answer: /10 years/,
        topic: /deleted records/,
      },
      {
        kind: "do not repeat",
        question: "Which branch was pushed?",
        answer: /sync\/retention-v2/,
        topic: /Push/,
      },
      {
        kind: "open question",
        question: "What waits for the owner?",
        answer: /over mobile data/,
        topic: /Status/,
      },
    ],
  },
  {
    name: "shop",
    turns: 2_000,
    events: {
      2: {
        owner: "Prices are stored as text, because the old till rounds decimals.",
        agent: "Stored as text.",
      },
      900: {
        owner: "Try caching the basket at the edge",
        agent: `${DETAIL}Reverted: guests saw each other's baskets.`,
      },
      1_500: { owner: "Free shipping starts at 60 now instead of 40", agent: "Changed to 60." },
      1_600: {
        owner: "Tell the newsletter list about it",
        agent: "Sent.",
        commands: [
          { input: "node scripts/send-newsletter.js --campaign autumn-60", output: "sent" },
        ],
      },
      1_990: {
        owner: "Clean up the checkout folder",
        agent: "Done.",
        files: ["src/checkout/steps.ts", "src/checkout/address.ts"],
      },
    },
    questions: [
      {
        kind: "decision",
        question: "Why are prices text?",
        answer: /old till rounds decimals/,
        topic: /prices/i,
      },
      {
        kind: "dead end",
        question: "Why no edge cache?",
        answer: /saw each other's baskets/,
        topic: /edge/,
      },
      {
        kind: "changed requirement",
        question: "When is shipping free?",
        answer: /starts at 60 now/,
        topic: /shipping/,
      },
      {
        kind: "do not repeat",
        question: "Which campaign was sent?",
        answer: /autumn-60/,
        topic: /newsletter/,
      },
      {
        kind: "file list",
        question: "Which checkout files changed?",
        answer: /src\/checkout\/address\.ts/,
        topic: /checkout/,
      },
    ],
  },
];
