// The made-up work of the `showcase` state: one person, four projects, three accounts. The
// stand-in programs beside this file play the steps; the app does the rest.
import * as DateTime from "effect/DateTime";

export interface ShowcaseStep {
  readonly say?: string;
  /** Without output it goes on for as long as the app is open. */
  readonly run?: { readonly title: string; readonly command: string; readonly output?: string };
  readonly approve?: { readonly title: string; readonly command: string; readonly output: string };
  readonly edit?: { readonly path: string; readonly text: string };
  /** Input of `show_beside_chat`, with paths from the project's folder. */
  readonly show?: Readonly<Record<string, unknown>>;
  /** Input of `ask_question`. */
  readonly ask?: Readonly<Record<string, unknown>>;
  /** Started a cloud agent by this schedule. */
  readonly cloud?: string;
  /** The share of the context that is used from here on. */
  readonly context?: number;
  /** The account's limit ends the turn. */
  readonly limit?: true;
}

interface ShowcaseTurn {
  readonly user: string;
  readonly steps: ReadonlyArray<ShowcaseStep>;
  /** What another account does once this one stopped at its limit. */
  readonly goesOn?: ReadonlyArray<ShowcaseStep>;
  /** What the person did before they wrote this. */
  readonly before?: "looked" | "chose to stay on the account";
}

export type ShowcaseAccount = "claudeWork" | "claudePersonal" | "codex";
export interface ShowcaseChat {
  readonly title: string;
  readonly project: string;
  readonly account: ShowcaseAccount;
  readonly model: string;
  /** How the thread row looks once the last turn got as far as it goes. */
  readonly ends: "working" | "finished" | "asks" | "paused";
  /** What the computer's list says that its programs do. */
  readonly activity?: "tests" | "build";
  /** The person has looked at the end of it, so nothing about it is new. */
  readonly seen?: true;
  readonly turns: ReadonlyArray<ShowcaseTurn>;
}

export const SHOWCASE_ACCOUNTS = {
  claudeWork: {
    driver: "claudeAgent",
    displayName: "Claude Work",
    email: "sam@example.com",
    session: 46,
    resetsInHours: 2.4,
    week: 58,
    weekResetsInHours: 70,
  },
  claudePersonal: {
    driver: "claudeAgent",
    displayName: "Claude Personal",
    email: "sam.home@example.com",
    session: 91,
    resetsInHours: 1.6,
    week: 73,
    weekResetsInHours: 41,
  },
  codex: {
    driver: "codex",
    displayName: "Codex",
    email: "sam@example.com",
    session: 27,
    resetsInHours: 3.7,
    week: 34,
    weekResetsInHours: 112,
  },
} as const;

/** The pictures in `pages`, each made from the page beside it, by the folder of their project. */
export const SHOWCASE_PICTURES = {
  web: ["checkout-before", "checkout-after", "menu-after"],
  mobile: ["settings-dark"],
} as Readonly<Record<string, ReadonlyArray<string>>>;

const OPUS = "claude-opus-5-6";
const SONNET = "claude-sonnet-5-6";
const GUIDE_SCHEDULE = "trig_madeUpSetupGuide";

/** The first one is open when the app starts. */
export const SHOWCASE_CHATS: ReadonlyArray<ShowcaseChat> = [
  {
    title: "Fix the checkout page",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Half of our visitors leave at the checkout. Why?",
        steps: [
          {
            run: {
              title: "Read where visitors leave",
              command: "pnpm report checkout --days 30",
              output: "account 52% leave\naddress 6% leave\npayment 4% leave\n",
            },
          },
          {
            say: "They leave where the page asks for an account. I build a checkout without one, on a single page.",
          },
          {
            edit: {
              path: "src/checkout/Checkout.tsx",
              text: "export const Checkout = () => <OnePageForm guest />;\n",
            },
          },
          {
            run: {
              title: "Run the checkout tests",
              command: "pnpm test checkout",
              output: "48 passed\n",
            },
          },
          {
            show: {
              id: "checkout",
              title: "Checkout",
              items: [
                {
                  id: "before",
                  path: "pictures/checkout-before.webp",
                  caption: "Before: an account first, then two more steps",
                  group: "checkout",
                },
                {
                  id: "after",
                  path: "pictures/checkout-after.webp",
                  caption: "After: one page, no account needed",
                  group: "checkout",
                },
              ],
            },
          },
          {
            say: "The new checkout works. All tests pass.",
          },
          {
            ask: {
              questions: [
                {
                  id: "checkout",
                  header: "Checkout",
                  question: "Which checkout should go live?",
                  about: "checkout",
                  evidence: {
                    reason: "In a test, 8 of 10 people paid on the new page, 5 on the old.",
                    blocks: [],
                  },
                  options: [
                    {
                      label: "The new page",
                      description: "One page, no account needed.",
                      recommended: true,
                      shows: "after",
                    },
                    {
                      label: "Keep the old one",
                      description: "Three steps, account first.",
                      shows: "before",
                    },
                  ],
                },
              ],
            },
          },
          { say: "The new checkout is live. I will look at the numbers again tomorrow." },
        ],
      },
    ],
  },
  {
    title: "Name the new plan",
    project: "web",
    account: "claudeWork",
    model: SONNET,
    ends: "asks",
    turns: [
      {
        user: "We need a name for the plan between Free and Business.",
        steps: [
          { say: "I compared 20 pricing pages. Three names are clear and still free." },
          {
            ask: {
              questions: [
                {
                  id: "plan",
                  header: "Plan name",
                  question: "What should the new plan be called?",
                  options: [
                    { label: "Team", description: "Says who it is for." },
                    { label: "Plus", description: "Says that it is more than Free." },
                    { label: "Studio", description: "Sounds like creative work." },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
  },
  {
    title: "Retry failed webhooks",
    project: "api",
    account: "claudeWork",
    model: OPUS,
    ends: "working",
    activity: "tests",
    turns: [
      {
        user: "Webhooks that fail are lost. Send them again.",
        steps: [
          { say: "Failed webhooks now go to a queue and are sent again, five times at most." },
          {
            edit: {
              path: "src/webhooks/retry.ts",
              text: "export const RETRY_AFTER_MINUTES = [1, 5, 30, 120, 720];\n",
            },
          },
          { run: { title: "Run the webhook tests", command: "pnpm test webhooks" } },
        ],
      },
    ],
  },
  {
    title: "Delete old test accounts",
    project: "api",
    account: "claudeWork",
    model: SONNET,
    ends: "asks",
    turns: [
      {
        user: "Staging is full of old test accounts. Clean it up.",
        steps: [
          { say: "I found 1,240 test accounts that nobody used for a year." },
          {
            approve: {
              title: "Delete 1,240 test accounts on staging",
              command: "pnpm accounts:clean staging",
              output: "1240 deleted\n",
            },
          },
          { say: "All 1,240 test accounts are gone from staging." },
        ],
      },
    ],
  },
  {
    title: "Move orders to Postgres",
    project: "api",
    account: "claudePersonal",
    model: OPUS,
    ends: "finished",
    seen: true,
    turns: [
      {
        user: "Move the orders from MySQL to Postgres. Nothing may get lost.",
        steps: [
          { context: 0.34 },
          {
            say: "I copy the orders in ten parts and compare each part before I start the next one.",
          },
          {
            run: {
              title: "Copy parts 1 to 6",
              command: "pnpm orders:copy --parts 1-6",
              output: "6 of 10 parts copied, 0 differences\n",
            },
          },
          { say: "Six of ten parts are copied, and every order matches." },
          { limit: true },
        ],
        goesOn: [
          {
            run: {
              title: "Copy parts 7 to 10",
              command: "pnpm orders:copy --parts 7-10",
              output: "10 of 10 parts copied, 0 differences\n",
            },
          },
          {
            say: "**All 18,200 orders are in Postgres.** I went on at part 7 and compared every order with the old database: no differences.",
          },
        ],
      },
    ],
  },
  {
    title: "Speed up the search",
    project: "api",
    account: "claudePersonal",
    model: SONNET,
    ends: "paused",
    seen: true,
    turns: [
      {
        user: "Why does the search take two seconds?",
        steps: [{ say: "It reads every product for each search. An index would fix that." }],
      },
      {
        user: "Good, add the index.",
        before: "chose to stay on the account",
        steps: [{ say: "I add the index and measure again." }, { limit: true }],
      },
    ],
  },
  {
    title: "Fix the phone menu",
    project: "web",
    account: "codex",
    model: "gpt-6.3-astra",
    ends: "finished",
    turns: [
      {
        user: "On phones the menu covers the headline.",
        steps: [
          {
            edit: { path: "src/menu.css", text: ".menu { position: static; }\n" },
          },
          {
            show: {
              id: "menu",
              title: "Phone menu",
              items: [
                { id: "after", path: "pictures/menu-after.webp", caption: "The menu on a phone" },
              ],
            },
          },
          {
            say: "The menu no longer covers the headline. It opens below the bar and pushes the page down.",
          },
        ],
      },
    ],
  },
  {
    title: "Add a dark mode",
    project: "mobile",
    account: "claudeWork",
    model: OPUS,
    ends: "finished",
    turns: [
      {
        user: "The app needs a dark mode. Start with a plan.",
        steps: [
          {
            say: "Here is the plan: collect the colors, then change the settings, the orders and the product page, and check the contrast at the end.",
          },
        ],
      },
      {
        user: "Go ahead with the colors.",
        before: "looked",
        steps: [
          {
            edit: { path: "src/theme/colors.ts", text: 'export const surface = "#0b1120";\n' },
          },
          { say: "All 46 colors are in one file now, each with a dark twin." },
        ],
      },
      {
        user: "Now the settings, with a switch.",
        steps: [
          {
            edit: { path: "src/screens/Settings.tsx", text: "export const darkMode = true;\n" },
          },
          {
            show: {
              id: "settings",
              title: "Settings",
              items: [
                {
                  id: "dark",
                  path: "pictures/settings-dark.webp",
                  caption: "The settings in dark mode",
                },
              ],
            },
          },
          { say: "The settings have a switch for dark mode, and it works at once." },
        ],
      },
      {
        user: "And the orders and the product page.",
        steps: [
          {
            edit: { path: "src/theme/screens.ts", text: "export const screens = 12;\n" },
          },
          { say: "Orders and the product page follow the phone's setting." },
        ],
      },
      {
        user: "Check the contrast too.",
        steps: [
          {
            run: {
              title: "Check the contrast",
              command: "pnpm contrast",
              output: "3 texts too pale, fixed\n",
            },
          },
          { say: "Three gray texts were too pale. They are easy to read now." },
        ],
      },
    ],
  },
  {
    title: "Make the app start faster",
    project: "mobile",
    account: "claudeWork",
    model: SONNET,
    ends: "working",
    activity: "build",
    seen: true,
    turns: [
      {
        user: "The app takes four seconds to start. Find out why.",
        steps: [
          { context: 0.82 },
          {
            run: {
              title: "Measure the start",
              command: "pnpm measure:start",
              output: "fonts 1.9 s\nmap 1.2 s\nrest 0.9 s\n",
            },
          },
          {
            say: "The fonts and the map take three of the four seconds. Both can load later.",
          },
        ],
      },
      {
        user: "Do that, then build it so that I can try it.",
        steps: [
          { context: 0.03 },
          {
            edit: { path: "src/start.ts", text: 'export const later = ["fonts", "map"];\n' },
          },
          { run: { title: "Build the app", command: "pnpm build:android" } },
        ],
      },
    ],
  },
  {
    title: "Rewrite the setup guide",
    project: "docs",
    account: "claudeWork",
    model: SONNET,
    ends: "finished",
    seen: true,
    turns: [
      {
        user: "Rewrite the setup guide and try every step on a clean computer.",
        steps: [
          { cloud: GUIDE_SCHEDULE },
          {
            say: "A cloud agent goes through the guide on a clean computer. I read its report when it is done.",
          },
        ],
      },
    ],
  },
];

interface CloudAgent {
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly branch: string;
  readonly minutesAgo: number;
  readonly state: "working" | "asks" | "finished";
  readonly schedule?: string;
  readonly task: string;
  readonly words: string;
}

const CLOUD_AGENTS: Partial<Record<ShowcaseAccount, ReadonlyArray<CloudAgent>>> = {
  claudeWork: [
    {
      id: "session_madeupGuide",
      title: "Try the setup guide on a clean computer",
      project: "docs",
      branch: "docs/setup-guide",
      minutesAgo: 1,
      state: "working",
      schedule: GUIDE_SCHEDULE,
      task: "Follow the setup guide step by step on a clean computer and write down what fails.",
      words: "Steps 1 to 7 work. Step 8 needs a newer Node.js than the guide says.",
    },
    {
      id: "session_madeupLinks",
      title: "Check all links in the docs",
      project: "docs",
      branch: "docs/dead-links",
      minutesAgo: 38,
      state: "finished",
      task: "Check every link in the docs and fix the dead ones.",
      words: "I checked 412 links and fixed the nine dead ones.",
    },
  ],
  claudePersonal: [
    {
      id: "session_madeupLibraries",
      title: "Update the libraries",
      project: "api",
      branch: "chore/libraries",
      minutesAgo: 12,
      state: "asks",
      task: "Update all libraries that have a newer version.",
      words:
        "31 of 32 libraries are up to date. The last one drops support for Node.js 20. May I update it too?",
    },
    {
      id: "session_madeupImages",
      title: "Make the product pictures smaller",
      project: "web",
      branch: "perf/pictures",
      minutesAgo: 95,
      state: "finished",
      task: "Make the product pictures smaller without a visible difference.",
      words: "640 pictures went from 310 MB to 74 MB.",
    },
  ],
};

/** An account's cloud agents as Claude Code lists them, dated back from `now`. */
export const showcaseCloud = (account: ShowcaseAccount, now: DateTime.Utc) => {
  const agents = CLOUD_AGENTS[account] ?? [];
  const ago = (minutes: number) => DateTime.formatIso(DateTime.subtract(now, { minutes }));
  return {
    sessions: agents.map(({ id, title, project, branch, minutesAgo, state, schedule }) => ({
      id,
      title,
      worker_status: state === "working" ? "running" : "idle",
      environment_kind: "anthropic_cloud",
      repository: { owner: "acme", name: project },
      current_branch: branch,
      lifecycle_status: "active",
      created_at: ago(minutesAgo + 25),
      updated_at: ago(minutesAgo),
      last_event_at: ago(minutesAgo),
      ...(state === "asks" ? { summary: { status_category: "need_input" } } : {}),
      ...(schedule === undefined ? {} : { trigger_id: schedule }),
    })),
    transcripts: Object.fromEntries(
      agents.map(({ id, minutesAgo, task, words }) => [
        id,
        [
          {
            type: "user",
            uuid: `${id}-task`,
            timestamp: ago(minutesAgo + 25),
            message: { content: task },
          },
          {
            type: "assistant",
            uuid: `${id}-words`,
            timestamp: ago(minutesAgo),
            message: { content: [{ type: "text", text: words }] },
          },
        ],
      ]),
    ),
  };
};
