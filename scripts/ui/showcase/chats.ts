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
  /** Inputs of `flag_attention`. */
  readonly flags?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  /** What the agent does when the person asks back instead of answering `ask`. */
  readonly clarified?: ReadonlyArray<ShowcaseStep>;
  /** It then shows the same questions again. */
  readonly asksAgain?: true;
  /** Asks with the program's own question tool. Claude only. */
  readonly native?: true;
  /** Input of `send_to_user`. */
  readonly send?: Readonly<Record<string, unknown>>;
  /** Seconds in which nothing happens. */
  readonly pause?: number;
  /** Started a cloud agent by this schedule. */
  readonly cloud?: string;
  /** The share of the context that is used from here on. */
  readonly context?: number;
  /** The account's limit ends the turn. */
  readonly limit?: true;
  /** The program reports this error, which ends the turn. */
  readonly fail?: string;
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
  /** What the agent does once the person answered with these words. */
  readonly answers?: ReadonlyArray<ShowcaseTurn>;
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

const BRANCH_REPLY =
  "Delete removes the twelve branches from this computer and from the server. Nine of them are merged, so nothing is lost there.\n\nThree are not merged:\n\n- `price-table` has the new layout of the price page, 14 commits.\n- `try-cache` is an experiment that made the page slower.\n- `old-footer` changes one line that no longer exists.\n\nA deleted branch can be brought back for 90 days. After that its commits are gone. If you keep all twelve, nothing changes, but the list stays long and the nightly check goes on building each of them.";
const askBack = (reply: ReadonlyArray<ShowcaseStep>, questions: ReadonlyArray<unknown>) => ({
  ask: { questions },
  clarified: reply,
  asksAgain: true as const,
});
const SHOP_OPTIONS = {
  currency: ["Euro", "US dollar", "Both"],
  shipping: ["The customer", "The shop", "Free from 50 euros"],
  launch: ["This week", "Next month", "After the holidays"],
  returns: ["14 days", "30 days", "100 days"],
};

const PHOTO_REPORT = `I looked at how the shop keeps its photos today, and at three places where they could live instead.

## Where they are now

All 8,400 photos are in the folder \`public/photos\`, together with the code. Each release copies them again. That is why a release takes **eleven minutes**, and nine of them are the photos.

## What visitors notice

The page asks for the large photo, also on a phone. On a slow connection the first photo appears after about four seconds. Every third visitor has left by then.

## What I tried

I moved 200 photos to each of the three places and opened the front page from five cities:

| Place | First photo | Cost a month | Work to move |
| --- | ---: | ---: | --- |
| Our own server | 2.1 s | 0 euros | one day |
| Storage with a cache | 0.6 s | 14 euros | two days |
| Photo service | 0.4 s | 79 euros | three days |

## What I could not find out

- How many photos come next year. I counted with 3,000 more.
- Whether the old addresses are printed anywhere. If they are, they have to keep working.`;

const PHOTO_REPLY = `## Moving back later

Yes, you can go back, and it is **cheapest from the storage**: the files keep their names there.

| From | Time to go back | What is lost |
| --- | ---: | --- |
| Our own server | none | nothing |
| Storage with a cache | half a day | nothing |
| Photo service | two days | the crops made there |

The photo service keeps its crops under its own addresses. **Those stop working** on the day the contract ends.`;

const later = { when: "later" };
/** Steps, checks and decisions that wait, and more of them for when there is time. */
export const BOX_CHATS: ReadonlyArray<ShowcaseChat> = [
  {
    title: "Fix the login form",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Fix the login form and get it ready to ship.",
        steps: [
          {
            say: "The form keeps the address now when the password is wrong. The tests pass, and the change is in a pull request.",
          },
          {
            flags: [
              {
                kind: "do",
                when: "now",
                text: "Merge the login fix",
                why: "The release starts from the main branch, so it waits for this. The checks passed.",
                url: "https://github.com/acme/web/pull/212",
                merge: true,
              },
              {
                kind: "do",
                ...later,
                text: "Sign in to the package registry again",
                why: "Your sign-in ends on Friday. Without it the next release cannot be published.",
                command: "npm login --scope=@acme --registry=https://registry.example.com",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    title: "Write to the first customers",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "finished",
    turns: [
      {
        user: "Draft the letter to our first customers.",
        steps: [
          {
            show: {
              id: "letter",
              title: "The letter",
              items: [
                {
                  id: "draft",
                  caption: "Draft",
                  markdown:
                    "### Thank you for being early\n\nYou ordered in our first week. As a small thank you, your next parcel travels for free.\n\nThe offer runs until the end of March. You do not need a code.\n\nSam from Acme",
                },
              ],
            },
          },
          { say: "The letter is short and names one offer. I found 214 addresses." },
          {
            flags: [
              {
                kind: "check",
                ...later,
                text: "Read the letter to our first customers",
                why: "It goes to 214 people. Nothing is sent before you accept it.",
                about: "letter",
              },
            ],
          },
          {
            ask: {
              later: true,
              questions: [
                {
                  id: "sender",
                  header: "Sender",
                  question: "Whose name should the letter carry?",
                  options: [
                    { label: "Sam", description: "Customers know the name from the parcels." },
                    { label: "The Acme team", description: "It stays right when people change." },
                  ],
                },
              ],
            },
          },
          { say: "The letter is ready." },
        ],
      },
    ],
  },
];

/** Eight things for the person. Each answer ends in its own way: at work, done, or failed. */
export const TODO_CHATS: ReadonlyArray<ShowcaseChat> = [
  {
    title: "Fix the login form",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Fix the login form and get it ready to ship.",
        steps: [
          { say: "The form keeps the address now when the password is wrong. The tests pass." },
          {
            flags: [
              {
                kind: "do",
                when: "now",
                text: "Merge the login fix",
                why: "The release starts from the main branch, so it waits for this. The checks passed.",
                url: "https://github.com/acme/web/pull/212",
                merge: true,
              },
              {
                kind: "do",
                ...later,
                text: "Sign in to the package registry again",
                why: "Your sign-in ends on Friday. Without it the next release cannot be published.",
                command: "npm login --scope=@acme --registry=https://registry.example.com",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    title: "Write to the first customers",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "finished",
    turns: [
      {
        user: "Draft the letter to our first customers.",
        steps: [
          {
            flags: [
              {
                kind: "check",
                ...later,
                text: "Read the letter to our first customers",
                why: "It goes to 214 people. Nothing is sent before you accept it.",
              },
            ],
          },
          {
            ask: {
              later: true,
              questions: [
                {
                  id: "sender",
                  header: "Sender",
                  question: "Whose name should the letter carry?",
                  options: [
                    { label: "Sam", description: "Customers know the name from the parcels." },
                    { label: "The Acme team", description: "It stays right when people change." },
                  ],
                },
              ],
            },
          },
          { say: "The letter is short and names one offer. I found 214 addresses." },
        ],
      },
    ],
    answers: [
      {
        user: "The Acme team",
        steps: [
          { say: "The letter carries the name of the team now. I check all 214 addresses." },
          { run: { title: "Check the addresses", command: "npm run check:addresses" } },
        ],
      },
    ],
  },
  {
    title: "Move the product photos",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Releases are slow because of the photos. Where should they live?",
        steps: [
          { say: "Each release copies all 8,400 photos again." },
          {
            flags: [
              {
                kind: "do",
                ...later,
                text: "Delete the old photo folder",
                why: "It takes 12 GB on your computer, and nothing reads it any more.",
              },
            ],
          },
          {
            ask: {
              questions: [
                {
                  id: "photos",
                  header: "Photos",
                  question: "Where should the product photos live?",
                  options: [
                    { label: "Storage with a cache", description: "14 euros a month." },
                    { label: "Our own server", description: "Free, and three times slower." },
                  ],
                },
              ],
            },
          },
          { say: "I copy the photos there tonight." },
        ],
      },
    ],
  },
  {
    title: "Prepare the spring sale",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "finished",
    turns: [
      {
        user: "Prepare the page for the spring sale.",
        steps: [
          {
            ask: {
              later: true,
              questions: [
                {
                  id: "discount",
                  header: "Discount",
                  question: "How much should the spring sale take off?",
                  options: [
                    { label: "Ten percent", description: "What last year had." },
                    { label: "Twenty percent", description: "More orders, less for each." },
                  ],
                },
              ],
            },
          },
          {
            flags: [
              {
                kind: "do",
                ...later,
                text: "Order the banners for the shop window",
                why: "The printer needs five days.",
                url: "https://print.example.com/orders",
              },
            ],
          },
          { say: "The page is ready. It goes online with the sale." },
        ],
      },
    ],
    answers: [
      {
        user: "Ten percent",
        steps: [{ say: "The page says ten percent now." }],
      },
      {
        user: "Order the banners for the shop window",
        steps: [{ fail: "The connection to the service was lost." }],
      },
    ],
  },
];

/** Questions that a person can ask back on: the agent answers and shows the card again. */
export const ASK_BACK_CHATS: ReadonlyArray<ShowcaseChat> = [
  {
    title: "Move the product photos",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Releases are slow because of the photos. Where should they live?",
        steps: [
          {
            show: {
              id: "photo-plans",
              title: "The three plans",
              items: [
                {
                  id: "server",
                  caption: "Our own server",
                  markdown:
                    "### Our own server\n\n1. Copy the photos to a second folder.\n2. Point the shop at it.\n3. Leave them out of each release.",
                },
                {
                  id: "storage",
                  caption: "Storage with a cache",
                  markdown:
                    "### Storage with a cache\n\n1. Open the storage and copy the photos.\n2. Send the old addresses to the new ones.\n3. Take the photos out of the code.",
                },
                {
                  id: "service",
                  caption: "Photo service",
                  markdown:
                    "### Photo service\n\n1. Sign the contract for a year.\n2. Let the service fetch every photo.\n3. Change each page to ask for the size it needs.",
                },
              ],
            },
          },
          { say: PHOTO_REPORT },
          askBack(
            [
              { say: "I'll look at what it takes to go back." },
              {
                run: {
                  title: "Count the pages that name a photo",
                  command: "rg --count photos src",
                  output: "src/pages/product.tsx:4\nsrc/pages/front.tsx:2\n",
                },
              },
              {
                run: {
                  title: "Look for printed addresses",
                  command: "rg photos docs/print",
                  output: "docs/print/flyer.md: https://shop.example.com/photos/tent.jpg\n",
                },
              },
              {
                run: {
                  title: "Read the contract of the photo service",
                  command: "cat docs/contracts/photo-service.md",
                  output: "The contract runs for a year.\n",
                },
              },
              { pause: 5 },
              { say: PHOTO_REPLY },
            ],
            [
              {
                id: "photos",
                header: "Product photos",
                question: "Where should the shop keep its product photos?",
                about: "photo-plans",
                evidence: {
                  reason:
                    "This decides how long a release takes and what a visitor on a phone waits for. If nobody answers, the photos stay in the code and releases stay at eleven minutes.",
                  blocks: [
                    {
                      _tag: "table",
                      title: "Cost over three years",
                      columns: ["Place", "First year", "Three years"],
                      columnStyles: ["text", "number", "number"],
                      rows: [
                        ["Our own server", "0 euros", "0 euros"],
                        ["Storage with a cache", "168 euros", "504 euros"],
                        ["Photo service", "948 euros", "2,844 euros"],
                      ],
                    },
                  ],
                },
                options: [
                  {
                    label: "Our own server",
                    shows: "server",
                    description:
                      "Costs nothing and is done in a day. Releases take two minutes. Visitors far away still wait about two seconds for the first photo, and a busy day slows the photos and the shop together. We also have to make our own copies, which nobody does today.",
                  },
                  {
                    label: "Storage with a cache",
                    shows: "storage",
                    recommended: true,
                    description:
                      "Costs 14 euros a month and takes two days. The first photo is there in about half a second everywhere, and releases take two minutes. The old addresses need a rule that sends them on. If that rule is ever lost, links in old newsletters show no photo.",
                  },
                  {
                    label: "Photo service",
                    shows: "service",
                    description:
                      "Costs 79 euros a month with a contract for a year and takes three days. It cuts every photo to the size a phone needs, so it is the fastest. Leaving it later is the hardest of the three, because the cut photos stay with the service.",
                  },
                ],
              },
            ],
          ),
          { say: "The photos have moved." },
        ],
      },
    ],
  },
  {
    title: "Clean up the old branches",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Look at the old branches and tell me what we can remove.",
        steps: [
          { say: "I looked at all twelve branches and compared each one with `main`." },
          askBack(
            [
              { pause: 5 },
              { send: { message: BRANCH_REPLY } },
              { say: "I show you the decision again." },
            ],
            [
              {
                id: "branches",
                header: "Old branches",
                question: "What should happen to the twelve old branches?",
                options: [
                  { label: "Delete all", description: "The list is short again." },
                  { label: "Delete the merged ones", description: "Nine go, three stay." },
                  { label: "Keep them", description: "Nothing changes." },
                ],
              },
            ],
          ),
          { say: "Done. The list is up to date." },
        ],
      },
    ],
  },
  {
    title: "Set up the shop",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Set up the shop.",
        steps: [
          { say: "The pages are ready. Four things are yours to decide." },
          askBack(
            [
              { pause: 5 },
              {
                say: "Shipping costs about 5 euros for each box. If the shop pays, every product has to cost a little more, and small orders earn less. If the customer pays, the price on the page looks lower, but some people leave when they see the total.",
              },
            ],
            (["currency", "shipping", "launch", "returns"] as const).map((id) => ({
              id,
              header: {
                currency: "Currency",
                shipping: "Shipping",
                launch: "Launch",
                returns: "Returns",
              }[id],
              question: {
                currency: "Which currency do the prices use?",
                shipping: "Who pays for shipping?",
                launch: "When does the shop open?",
                returns: "How long can people send things back?",
              }[id],
              options: SHOP_OPTIONS[id].map((label) => ({
                label,
                description: "Can be changed later in the settings.",
              })),
            })),
          ),
          { say: "The shop is set up." },
        ],
      },
    ],
  },
  {
    title: "Choose the search",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "Which search should the shop get?",
        steps: [
          { say: "I tried three searches with the real product list." },
          {
            native: true,
            ...askBack(
              [
                { pause: 5 },
                {
                  say: "All three find misspelled words. Only the first one runs without another service.",
                },
              ],
              [
                {
                  header: "Search",
                  question: "Which search should the shop get?",
                  multiSelect: false,
                  options: [
                    { label: "Built in", description: "Runs in the shop itself." },
                    { label: "Hosted", description: "Costs 20 euros a month." },
                  ],
                },
                {
                  header: "Language",
                  question: "Which languages should it know?",
                  multiSelect: true,
                  options: [
                    { label: "English", description: "Most products have it." },
                    { label: "German", description: "Half of them have it." },
                  ],
                },
              ],
            ),
          },
          { say: "The search is in." },
        ],
      },
    ],
  },
  {
    title: "Plan the deliveries",
    project: "web",
    account: "claudeWork",
    model: OPUS,
    ends: "asks",
    turns: [
      {
        user: "How should we send the orders?",
        steps: [
          { say: `${BRANCH_REPLY}\n\nFor the deliveries I compared four ways to send a box.` },
          askBack(
            [{ pause: 5 }, { say: `${BRANCH_REPLY}\n\nThis is the last line of the reply.` }],
            [
              {
                id: "delivery",
                header: "Deliveries",
                question:
                  "Which of the four ways should the shop use to send its orders in the first year, before we know how many boxes there are?",
                evidence: {
                  reason:
                    "The first orders go out next week. Whatever we choose is printed on every bill, so a change later costs a new design. If you don't answer, the boxes wait.",
                  blocks: [
                    {
                      _tag: "table",
                      title: "What each way costs for 100 boxes",
                      columns: ["Way", "Cost", "Days"],
                      rows: [
                        ["Post", "490 euros", "2 to 4"],
                        ["Courier", "890 euros", "1"],
                        ["Pick up", "0 euros", "0"],
                        ["Own car", "310 euros", "1 to 2"],
                      ],
                    },
                  ],
                },
                options: ["Post", "Courier", "Pick up", "Own car"].map((label) => ({
                  label,
                  description: `${label} for every order. Works from the first day, needs a contract for a year, and can be combined with the others once there are more than 200 orders in a month.`,
                })),
              },
            ],
          ),
          { say: "The deliveries are set up." },
        ],
      },
    ],
  },
];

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
