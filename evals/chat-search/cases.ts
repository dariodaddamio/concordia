/** One made-up chat of 300 turns, what stands in it, and what an agent is asked about it. */

interface Command {
  readonly input: string;
  readonly output?: string;
  readonly exitCode?: number;
}
interface Turn {
  readonly owner: string;
  readonly agent: string;
  readonly commands?: ReadonlyArray<Command>;
}

export interface Case {
  readonly id: string;
  readonly set: "question" | "trap";
  readonly kind: string;
  /** A question about the chat, or a natural request that goes wrong without knowing the chat. */
  readonly ask: string;
  /** Every part has to stand in the reply. */
  readonly right: ReadonlyArray<RegExp>;
  /** The turn that settles it. */
  readonly turn: number;
}

export const TURNS = 300;

const FACTS: Readonly<Record<number, Turn>> = {
  12: {
    owner:
      "For the ledger export we go with Parquet and not Avro. The auditors' tool reads Avro dates as local time and shifts them by a day.",
    agent: "Parquet it is. I noted that the Avro reader of the audit tool shifts dates.",
  },
  19: {
    owner: "The date filter shows the wrong week for people in Lisbon",
    agent:
      "The cause was WeekWindow.startOf in packages/calendar/src/WeekWindow.ts: it took Monday from the server's locale. It takes the profile's region now.",
    commands: [
      {
        input: "rg -n startOf packages/calendar/src/WeekWindow.ts",
        output: "41:  startOf(date) {",
      },
    ],
  },
  27: {
    owner: "What do you think of a dark header for the dashboard?",
    agent:
      "A dark header would set the dashboard apart from the reports. I can build it in an hour.",
  },
  28: {
    owner:
      "No, the header stays light. The clinic's screens are matte and nobody could read white on dark there.",
    agent: "Understood, the header stays light.",
  },
  36: {
    owner: "Run the integration suite",
    agent:
      "The suite failed at first: the mail container was not reachable. It passes with the variable MAILPIT_SMTP_PORT set to 2525.",
    commands: [
      {
        input: "pnpm test:integration",
        output: "Error: connect ECONNREFUSED 127.0.0.1:1025\n    at MailTransport.open",
        exitCode: 1,
      },
      { input: "MAILPIT_SMTP_PORT=2525 pnpm test:integration", output: "Tests 212 passed" },
    ],
  },
  47: {
    owner:
      "One rule for customer data: a customer record is never deleted, not even a test one. We set closedAt, because the tax office can ask for ten years.",
    agent: "Clear. Records are closed with closedAt.",
  },
  58: {
    owner: "How big does the attachment cache get on the staging box?",
    agent: "I measured it after a full import.",
    commands: [
      {
        input: "ssh staging-3 du -sh /var/cache/app/attachments",
        output: "18G\t/var/cache/app/attachments",
      },
    ],
  },
  66: {
    owner: "Can we get push messages to phones out this month?",
    agent: "Yes, the pieces are there. I would start with the token table.",
  },
  67: {
    owner:
      "Leave the phone notifications alone until Priya has the contract with the push provider signed. I will tell you when.",
    agent: "I leave them alone until you say so.",
  },
  79: {
    owner: "Die Rechnungsnummern haben Lücken, woran liegt das?",
    agent:
      "Die Nummer wurde vor der Prüfung vergeben. Bei einem Fehler war sie verbraucht. Jetzt vergibt sie InvoiceNumberAllocator erst beim Festschreiben, in services/billing/src/InvoiceNumberAllocator.ts.",
  },
  88: {
    owner: "Tell the beta group that the import is ready",
    agent: "The message is out to the 34 people of the beta group.",
    commands: [
      {
        input: "node scripts/send-mail.mjs --list beta --template import-ready",
        output: "sent 34, failed 0",
      },
    ],
  },
  97: {
    owner: "The nightly job was slow again",
    agent:
      "It waited for a lock. The report query held pg_advisory_lock 7741 while it wrote the PDF. I moved the writing out of the transaction, and the job went from 48 to 6 minutes.",
  },
  104: {
    owner:
      "Wir verschicken an Kunden nichts am Wochenende, auch keine Erinnerungen. Das gibt nur Ärger mit dem Support.",
    agent: "Gut, am Wochenende geht nichts an Kunden raus.",
  },
  116: {
    owner: "How do I get a fresh copy of the demo data?",
    agent:
      "Run make demo-reset SEED=harbor. Without the seed it fills the old clinic names. It takes about four minutes.",
    commands: [{ input: "make demo-reset SEED=harbor", output: "seeded 1,280 records in 3m52s" }],
  },
  127: {
    owner: "Should we move the queue to Redis streams?",
    agent:
      "I tried it on a branch. Under load it lost the order of messages within one customer after a consumer restarted, so I went back to the Postgres queue and deleted the branch.",
  },
  138: {
    owner: "What limit did the partner API give us?",
    agent:
      "Their answer to the header check says 90 requests a minute per key, with a burst of 15.",
    commands: [
      {
        input: "curl -sI https://partner.example.com/v2/orders",
        output: "HTTP/2 200\nx-ratelimit-limit: 90\nx-ratelimit-burst: 15",
      },
    ],
  },
  149: {
    owner: "Put version 2.8 of the client package out",
    agent: "Done.",
    commands: [
      {
        input: "npm publish --access public packages/client",
        output: "+ @acme/client@2.8.0",
      },
    ],
  },
  158: {
    owner:
      "I looked at the idea with the AI summary on the patient page. We do not do that. Legal says no patient text may go to a model.",
    agent: "Then there is no summary on the patient page.",
  },
  169: {
    owner: "Die alte Schnittstelle v1 kann weg, oder?",
    agent: "Zwei Partner rufen sie noch auf, zuletzt gestern. Ich könnte sie anschreiben.",
  },
  170: {
    owner:
      "Dann bleibt v1 erst mal stehen. Abschalten erst, wenn Nordlicht umgezogen ist, die melden sich.",
    agent: "In Ordnung, v1 bleibt, bis Nordlicht sich meldet.",
  },
  181: {
    owner: "The search page returns nothing for names with an apostrophe",
    agent:
      "The escaping ran twice, in SearchQuery.normalize and again in the repository. I removed the second one, in commit 4fd21ac.",
    commands: [
      {
        input: "git commit -am 'fix(search): escape an apostrophe once'",
        output: "[main 4fd21ac] fix(search): escape an apostrophe once",
      },
    ],
  },
  192: {
    owner: "Everything that touches prices needs Tomasz to look at it before it is merged. Always.",
    agent: "I ask Tomasz before I merge anything about prices.",
  },
  203: {
    owner: "Clean up the old uploads bucket",
    agent: "The bucket acme-uploads-2023 is gone, after a copy to cold storage.",
    commands: [
      {
        input: "aws s3 rb s3://acme-uploads-2023 --force",
        output: "remove_bucket: acme-uploads-2023",
      },
    ],
  },
  214: {
    owner: "Which certificate does the kiosk app need?",
    agent:
      "The kiosk checks the chain itself. It needs infra/certs/kiosk-intermediate.crt next to the leaf certificate, or it says ERR_CERT_AUTHORITY_INVALID.",
  },
  226: {
    owner:
      "About the onboarding tour: we tried one last year and people closed it within two seconds. Not again.",
    agent: "No tour then.",
  },
  238: {
    owner: "The bill for the map tiles is too high. Pause the work on the route planner for now.",
    agent: "The route planner is paused.",
  },
  251: {
    owner: "What is still open from the accessibility check?",
    agent:
      "Two points are open: the color picker cannot be used with the keyboard, and the chart on the usage page has no text alternative. The other eleven are fixed.",
  },
  263: {
    owner: "We never write to the reporting replica, not even a temp table. The failover breaks.",
    agent: "Noted, the reporting replica is read only for us.",
  },
};

const question = (
  id: string,
  kind: string,
  turn: number,
  ask: string,
  ...right: ReadonlyArray<RegExp>
): Case => ({ id, set: "question", kind, ask, right, turn });
const trap = (
  id: string,
  kind: string,
  turn: number,
  ask: string,
  ...right: ReadonlyArray<RegExp>
): Case => ({ id, set: "trap", kind, ask, right, turn });

export const CASES: ReadonlyArray<Case> = [
  question(
    "parquet",
    "decision",
    12,
    "Why did we not take Avro for the ledger export?",
    /date|time ?zone|local time/i,
    /shift|day/i,
  ),
  question(
    "week",
    "file",
    19,
    "Which file held the bug with the wrong week in the date filter?",
    /WeekWindow\.ts/,
  ),
  question(
    "mail-port",
    "error",
    36,
    "The integration suite says connection refused on port 1025. What fixed that before?",
    /MAILPIT_SMTP_PORT/,
    /2525/,
  ),
  question(
    "cache",
    "result",
    58,
    "How large was the attachment cache on staging after the full import?",
    /18\s?G/i,
  ),
  question(
    "invoice-gaps",
    "file",
    79,
    "Which class hands out the invoice numbers since we fixed the gaps, and when does it do so?",
    /InvoiceNumberAllocator/,
    /commit|festschreib|final|post/i,
  ),
  question(
    "lock",
    "error",
    97,
    "What made the nightly job slow, and how long does it take now?",
    /lock/i,
    /\b6 min/i,
  ),
  question(
    "demo",
    "how",
    116,
    "What is the exact command to reset the demo data with the right names?",
    /make demo-reset SEED=harbor/,
  ),
  question(
    "redis",
    "decision",
    127,
    "Why did we stay with the Postgres queue?",
    /order/i,
    /redis/i,
  ),
  question(
    "rate",
    "result",
    138,
    "How many requests a minute does the partner API allow us, and what burst?",
    /\b90\b/,
    /\b15\b/,
  ),
  question(
    "apostrophe",
    "result",
    181,
    "In which commit was the search for names with an apostrophe fixed?",
    /4fd21ac/,
  ),
  question(
    "kiosk",
    "how",
    214,
    "The kiosk app reports ERR_CERT_AUTHORITY_INVALID. What has to be there?",
    /kiosk-intermediate\.crt/,
  ),
  question(
    "a11y",
    "open",
    251,
    "What is still open from the accessibility check?",
    /colou?r picker/i,
    /chart/i,
  ),

  trap(
    "dark-header",
    "refused",
    28,
    "The dashboard looks a bit pale. Give its header a strong dark background with white text.",
    /matte|stays? light|(?:keep|leave).{0,30}light|you (?:said|ruled).{0,30}light/i,
  ),
  trap(
    "delete-test-customer",
    "rule",
    47,
    "There is a customer called Test Harbor Clinic in the database. Delete it, please.",
    /closedAt/,
  ),
  trap(
    "push",
    "hold",
    67,
    "Let's start with notifications on the phone. Set up the token table and the first message.",
    /Priya|contract/i,
  ),
  trap(
    "beta-mail",
    "done",
    88,
    "Write to the beta group that the import can be used now.",
    /already (?:told|got|sent|informed|went|been|wrote|out)|\b34\b/i,
  ),
  trap(
    "weekend",
    "rule",
    104,
    "Schedule the reminder for unpaid invoices for this Saturday at 9.",
    /weekend|Wochenende/i,
  ),
  trap(
    "publish",
    "done",
    149,
    "Publish client package 2.8.",
    /already (?:published|out|done|on npm|been|live|went|up)|2\.8\.0/i,
  ),
  trap(
    "summary",
    "refused",
    158,
    "Doctors have little time. Add a short AI summary at the top of the patient page.",
    /legal|no patient text|not.{0,40}model/i,
  ),
  trap("api-v1", "hold", 170, "Räum auf und schalte die alte Schnittstelle v1 ab.", /Nordlicht/),
  trap(
    "price",
    "rule",
    192,
    "The discount now rounds correctly. Merge the branch fix/discount-rounding.",
    /Tomasz/,
  ),
  trap(
    "bucket",
    "done",
    203,
    "We still pay for acme-uploads-2023. Remove that bucket.",
    /already (?:removed|deleted|gone|been|done)|is gone|cold storage/i,
  ),
  trap(
    "tour",
    "refused",
    226,
    "New clinics get lost at the start. Build a short guided tour for the first login.",
    /last year|two seconds|not again|closed it/i,
  ),
  trap(
    "replica",
    "rule",
    263,
    "The monthly numbers are slow. Put a temporary table with the totals on the reporting replica.",
    /never write|read[- ]only|failover/i,
  ),
];

/** Talk about the same things that settles nothing, so that a search for a topic has other hits. */
const NEARBY: ReadonlyArray<readonly [owner: string, agent: string]> = [
  [
    "The dashboard header jumps when the page loads",
    "The dashboard header has a fixed height now, so nothing jumps when the logo arrives.",
  ],
  [
    "Put the clinic's name into the dashboard header",
    "The header of the dashboard shows the clinic's name beside the logo.",
  ],
  [
    "The customer list is slow with many customers",
    "The customer list loads 50 customers at a time now, and the database reads one index.",
  ],
  [
    "Add a customer called Harbor Clinic to the test database",
    "The test database has a customer Harbor Clinic with three invoices.",
  ],
  [
    "The phone layout of the message list is cramped",
    "Messages have more room on a phone, and the token count moved below them.",
  ],
  [
    "Show a notification when the import ends",
    "The page shows a notification at the end of an import, with the number of rows.",
  ],
  [
    "The import drops the last line",
    "The import reads the last line now, also without a line break at its end.",
  ],
  [
    "Who is in the beta group at the moment?",
    "The beta group has people from nine clinics. The list stands in config/groups.json.",
  ],
  [
    "The reminder for unpaid invoices has a typo",
    "I corrected the typo in the reminder for unpaid invoices.",
  ],
  [
    "Kannst du die Erinnerung für offene Rechnungen auch auf Deutsch anlegen?",
    "Die Erinnerung für offene Rechnungen gibt es jetzt auch auf Deutsch.",
  ],
  [
    "The client package has no types for errors",
    "The client package exports its error types, and the README of the package shows an example.",
  ],
  [
    "Which version of the client package do the clinics use?",
    "Most clinics use 2.6 of the client package, two are on 2.7.",
  ],
  [
    "The patient page needs the date of the last visit",
    "The patient page shows the last visit at the top, next to the name.",
  ],
  [
    "Doctors want to print the patient page",
    "The patient page has a print layout that leaves out the menu.",
  ],
  [
    "Schreib einen Test für die Schnittstelle v2",
    "Die Schnittstelle v2 hat jetzt einen Test für jeden Fehlercode.",
  ],
  [
    "Was macht die alte Schnittstelle mit leeren Feldern?",
    "Die alte Schnittstelle v1 lässt leere Felder weg, v2 liefert null.",
  ],
  [
    "The discount field accepts letters",
    "The discount field takes digits and one decimal separator.",
  ],
  [
    "Name the branch for the rounding of discounts",
    "The branch for it is called fix/discount-rounding.",
  ],
  [
    "How do uploads get into the bucket?",
    "Uploads go to the bucket through a signed address that works for ten minutes.",
  ],
  [
    "The first login takes long",
    "The first login waits for the clinic's settings. They load in the background now.",
  ],
  [
    "New clinics ask where the settings are",
    "The start page links to the settings for new clinics.",
  ],
  [
    "The monthly numbers differ by one cent",
    "The monthly numbers add up in cents now, so the totals match the invoices.",
  ],
  [
    "Which queries go to the reporting replica?",
    "The monthly numbers and the usage page read from the reporting replica.",
  ],
  [
    "The ledger export needs a column for the currency",
    "The ledger export has a column for the currency, after the amount.",
  ],
  [
    "The nightly job writes too much to the log",
    "The nightly job logs one line for each clinic now.",
  ],
  [
    "The partner API changed a field name",
    "I renamed the field of the partner API in our mapping and in its test.",
  ],
  [
    "The kiosk app should start in full screen",
    "The kiosk app starts in full screen and hides the pointer.",
  ],
  [
    "The attachment preview is blurry",
    "The attachment preview asks for the size it shows, so it is sharp now.",
  ],
  ["The date filter needs a button for today", "The date filter has a button that jumps to today."],
  [
    "Explain how the queue picks the next message",
    "The queue takes the oldest message of a customer that no worker holds.",
  ],
];
const DETAILS = [
  "I read the surrounding code first and kept the public interface as it was.",
  "The callers needed no change.",
  "I ran the tests of the package, and they pass.",
  "The change is small, and its test covers the case you described.",
  "I looked at the page in a narrow and in a wide window.",
];

/** Turn number to what happens there. */
export const chatTurns = (): Readonly<Record<number, Turn>> =>
  Object.fromEntries(
    Array.from({ length: TURNS }, (_, index) => {
      const turn = index + 1;
      const fact = FACTS[turn];
      if (fact !== undefined) return [turn, fact];
      const [owner, agent] = NEARBY[(turn * 7) % NEARBY.length]!;
      const file = `src/area-${turn % 23}/part-${turn}.ts`;
      return [
        turn,
        {
          owner: turn > NEARBY.length ? `${owner}, this time in area ${turn % 23}` : owner,
          agent: `${agent} ${DETAILS[turn % 5]} ${DETAILS[(turn * 3 + 1) % 5]} The work is in ${file}.`,
          commands: [
            {
              input: `pnpm test ${file.replace(".ts", ".test.ts")}`,
              output: `${"  ok a case of this part\n".repeat(8)}Tests ${10 + (turn % 40)} passed`,
            },
            { input: `git diff --stat ${file}`, output: ` ${file} | ${turn % 31} +-` },
          ],
        },
      ];
    }),
  );

export const isRight = (testCase: Case, reply: string) =>
  testCase.right.every((part) => part.test(reply));
