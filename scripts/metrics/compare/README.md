# Concordia against T3 Code

Measures a production build of this fork against T3 Code v0.1.17, the tag at
`7d83e0cad934e53da313b1e4e410695d9706669d`. The list below was committed before any result was
seen. Every item is reported, also where Concordia is slower or equal; an item that could not be
measured is named with the reason.

## Rules

- Both sides are built from source with the same Node, pnpm and build command, and run as
  `node dist/bin.mjs serve`, each with its own `node_modules` and its own data folder.
- Same machine, same seeded chats, same scripted agent. The agent is a separate process that
  speaks ACP over stdio, the protocol of real agents, and logs when a message reaches it and when
  it ends a turn.
- Each side seeds its own chats once through its own commands. Every run starts from a copy of
  that folder, at the same path.
- Runs alternate, A B then B A, with nothing else running. 10 runs a side or more. One number per
  run: where a run repeats a step, its median is the run's one sample.
- The same again with T3 Code on both sides gives the noise.
- A difference counts as larger than the noise only if the 95% interval of the difference of the
  medians (bootstrap over runs) leaves out zero, and the difference is larger than the one between
  the two equal sides.
- Reported: the median and the middle half (25% to 75%) of each side, and the raw runs as JSON.
- Processes are counted in every run by a small file loaded into both servers, which writes one
  line per started process. Checked against `strace`: the same number of git processes for the
  same turn, 177 of 177 and 130 of 130.
- No network: neither app can look for updates or send reports, so that work is on neither side.
- Every run begins with a warm file cache. The first start after a reboot is not measured.

## Part 1: waiting (milliseconds)

| Id                 | From                                      | Until                                                     |
| ------------------ | ----------------------------------------- | --------------------------------------------------------- |
| `start-to-typing`  | the server process is started             | the open chat's message field takes text                  |
| `reload-to-typing` | the page is loaded, nothing in cache      | the same, with the server already running                 |
| `open-long`        | click on a chat of about 2,000 rows       | its rows are on screen, first visit in this page          |
| `switch`           | click on a chat visited before            | its rows are on screen, going between two chats           |
| `send-new-1`       | Enter on the first message of a chat      | the agent has it, project is one repository               |
| `send-new-14`      | the same                                  | the same, project is a folder of 14 repositories          |
| `send-1`           | Enter on a later message                  | the agent has it, one repository                          |
| `send-14`          | the same                                  | the same, 14 repositories                                 |
| `done-1`           | the agent ends its turn                   | the chat no longer says it works, one repository          |
| `done-14`          | the same                                  | the same, 14 repositories                                 |
| `key-to-letter`    | key press in the chat of about 2,000 rows | the letter is painted, while another chat's agent streams |

Of the 14 repositories the agent changes one per turn, five are clean and eight hold uncommitted
work.

## Part 2: what it costs the computer

Each with 1 chat and with 8 chats that have been used, and one window open.

| Id                             | What                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------- |
| `processes-turn-1`, `-14`      | processes the server starts for one later turn, one and 14 repositories          |
| `processes-idle`               | processes the server starts in a minute in which nobody does anything            |
| `cpu-turn-1`, `-14`            | processor seconds of the server and what it started, for one later turn          |
| `cpu-idle`                     | the same for an idle minute                                                      |
| `memory-start`                 | memory of the server after start, window open                                    |
| `memory-hour`                  | the same after 60 turns, a turn a minute for an hour, played as fast as they run |
| `window-memory-start`, `-hour` | memory of the page (JavaScript heap after a collection) at the same two moments  |

An idle minute starts 30 seconds after the last turn ended. The scripted agent's own memory and
processor time are left out.

## Part 3: work it takes off you

A step is one click, one shortcut, or one text a person has to write. Looking at what is already on
screen is no step. Time is from the event to the goal with a script doing the steps without
thinking, so it is the app's share and not a person's. Each app is counted at its shortest way.

| Id             | Start                                                                               | Goal                                                                |
| -------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `limit`        | an agent reports its usage limit in the middle of a turn, a second account is ready | the second account's agent has the work                             |
| `away-…`       | a chat worked for an hour, another chat is open                                     | what was asked, what came out and what is left for you is on screen |
| `two-wait`     | five chats run, two of them wait for an answer, a sixth is open                     | both are answered                                                   |
| `fresh-chat`   | a chat got too long                                                                 | a new chat's agent has the task together with what came before      |
| `all-accounts` | a chat is open, three accounts are signed in                                        | what is left on each of the three is on screen                      |

How the goals are checked, written before the counted runs:

- `limit`: T3 Code offers to wait for the reset. Its shortest way on is the model picker, the
  account's name in its search, then Resume. The first ten rounds clicked through the picker,
  which is one step more; they are replaced by a later run.
- `away` is measured twice, because the answer depends on how the hour looked: one turn, and six
  turns with one result each. The goal is that every result and the open question have been
  visible in the window. Scrolling 500 pixels is one step.
- `two-wait`: both chats ask a question with two choices.
- `fresh-chat`: 97% of the context window is used. T3 Code's shortest way is a new chat that names
  the old one with `@`; its agent gets a pointer it can read the old chat through, while
  Concordia's gets a summary in the message. `/compact` is left out in both, because its time and
  result come from the provider.
- `all-accounts`: the one-time permission to read usage has been given in both.

## Added for the comparison of `634d0800`

Written before its counted runs. Every row above is measured again, unchanged. `--before` adds an
older Concordia as a third column in the same rounds; each order of the four runs of a round is
followed by its reverse.

| Id                                   | What                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------- |
| `cold-acp-…`, `cold-codex-…`         | Enter until the agent has the first message after a start of the server         |
| `…-used-typed`, `…-used-pasted`      | in a chat from before the start: 63 letters at 120 ms each, or pasted           |
| `…-new-typed`, `…-new-pasted`        | the same in a new chat                                                          |
| `…-unsent-agents`                    | agents started for 14 letters that are typed and deleted                        |
| `memory-during`, `memory-peak`       | server memory after each of the 60 turns of `memory-hour`: the middle, the most |
| `processes-ten-idle`, `cpu-ten-idle` | ten minutes without input, from 30 seconds after the 60 turns, totals           |
| `memory-ten-idle`                    | server memory at their end                                                      |

- Concordia starts an agent while a person types only for Codex and Claude and only in a chat that
  has been used. The scripted ACP agent gets no early start, so the Codex stand-in is measured too.
  Both stand-ins start in a fraction of a real agent's time.
- Enter follows the last letter or the paste after 300 ms. `send-…` above waits 2 seconds.
- Each `cold` number has a server start of its own: Codex is one program for all chats.
- `database-…`, `written-…` and `processes-wait-…` come from `--guard` and are reported as they are.

## Running it

```sh
vp run report:compare            # everything, 10 rounds, a night
vp run report:compare --short    # one small round, about seven minutes with the builds done
vp run report:compare --guard    # Concordia alone, about eight minutes, fails over a limit
```

`--guard` is for a change to what a message or an idle server does. It counts programs started,
trips to the database and, on Linux, what the server writes to disk, for a later message in one
and 14 repositories and for idle minutes, and fails when one is over its limit in `measure.ts`. A
new idle timer or a new process per message shows there. Raise a limit only with a reason.

Both fetch and build what is missing, and work on Windows, where memory and processor time are
those of the server process alone. Close everything else first.

## Results

Concordia's versions are named by commits from before its source was public. You cannot look them up,
and none of them is exactly the version you see here. To check a claim, run the comparison yourself.

### Concordia at `634d0800`

[`reports/634d0800`](reports/634d0800/README.md) is the newest report, with `f734f05a` measured in the
same rounds, where Concordia is worse and why, and what cannot be compared fairly.

### Concordia at `434e0dff`

[`results/linux.md`](results/linux.md) is the table, made with `--report` from the raw runs beside
it: ten rounds of everything in `linux.json`, then the start (20 rounds) in
`linux-start-and-limit.json` and the usage limit (20 rounds) in `linux-limit.json`, both measured
again after flaws in this harness were found. A later file replaces what it repeats.

What to know when reading them:

- `limit.ms` in Concordia is spread between 0.6 and 5.2 seconds, because the switch waits for a
  timer. In T3 Code it is a script's three steps without a pause, so a person takes longer.
- `cpu-idle.8-chats` holds the moment at which both apps close agents that were idle for two
  minutes. It bills about half a second of the agents' own time to each app.
- A few runs of `memory-hour` in both apps ended at 550 to 700 MB. The medians leave them out.
- Turns follow each other within seconds, so caches that would run out between real turns are warm.
- With this many rows, one or two differences just past their interval can still be chance.

### Concordia at `f734f05a`

`results/f734f05a` holds the same for the version after the work on speed that followed: ten rounds
of everything in `linux.json`, then the start and the usage limit (20 rounds) in
`linux-start-and-limit.json`, because the ten rounds ran before the flaws in both were known.

Nothing in the harness had to be repaired for the newer Concordia. Checked before the counted runs:
pictures of both apps at every measured moment, and the process counter against `strace` for one
later turn of each app, one and 14 repositories (T3 Code 50 of 50 and 101 of 101, Concordia 15 of
15 and 27 of 27). In both apps the sidebar row goes on saying that a chat works for about 2.3
seconds after the turn; `done` is about the open chat.

[`results/f734f05a/linux.md`](results/f734f05a/linux.md) is the table, with `434e0dff` beside it. The
two versions were measured on different machines, so compare their differences to T3 Code and not
their milliseconds. In 2 of 10 runs Concordia's server held 510 and 616 MB after the hour with one
chat; T3 Code stayed below 365 MB in all 20.
