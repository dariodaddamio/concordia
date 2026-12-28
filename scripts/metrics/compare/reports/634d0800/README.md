# Concordia `634d0800` against T3 Code v0.1.17

Measured on 25 and 26 December 2026 with a scripted agent on a Linux server, by the makers of
Concordia. The rules and the meaning of every row are in [the README](../../README.md); the rows
added this time were written down before their counted runs. [`table.md`](table.md) is the full
table, with the older Concordia `f734f05a` between the two. The raw runs are the JSON files here.
The commits of Concordia named here are from before its source was public and cannot be looked up.

## The short table

Medians. "Unclear" means that the 95% interval of the difference contains zero, or that the
difference is not larger than the one between two series of T3 Code.

| What                                                              | T3 Code v0.1.17 | Older Concordia | Concordia | Result    |
| :---------------------------------------------------------------- | --------------: | --------------: | --------: | :-------- |
| Steps to go on when an account hits its limit and a second is set |               3 |               0 |         0 | better    |
| Steps to see six finished results after being away                |               4 |               5 |         1 | better    |
| Steps to answer two agents that wait                              |               4 |               3 |         3 | better    |
| Programs started for one message, one repository                  |              51 |              16 |        16 | better    |
| Most server memory during 60 messages                             |          714 MB |          612 MB |    396 MB | better    |
| Processor time of ten idle minutes                                |           4.3 s |           4.3 s |     2.7 s | better    |
| First message to Codex in a used chat, typed, until it arrives    |          297 ms |          274 ms |    178 ms | better    |
| Start of the server until you can type                            |        2,366 ms |        2,139 ms |  2,231 ms | unclear   |
| Memory of the page after the start                                |           48 MB |           48 MB |     56 MB | **worse** |
| Agents started for words you type and delete, Codex               |               0 |               0 |         1 | **worse** |

## What was run

- `main.json`: the long part, 10 runs each of T3 Code, T3 Code again, `f734f05a` and `634d0800`.
- `cold.json`: the first message after a start, 10 runs each. `start-and-limit.json`: 20 runs each.
- No run failed or was repeated, except one that the replaced container cut off, and no other Node or agent process used the processor meanwhile.
- **Two machines.** The container was replaced in the middle of the night. `cold.json` and
  `start-and-limit.json` come from a machine at 2.30 GHz, `main.json` from one at 2.80 GHz. No row
  mixes them. The long part was started again from zero; its 18 runs from the first machine are in
  `main-first-machine.json` and in no table here. They point the same way in every clear row.
- `main.json` measured the start and the limit too, with 10 runs each. The table takes the 20 runs.
  The other set says: start 3,193 ms for T3 Code and 3,409 ms for Concordia, unclear, so the small
  lead in the table is not a result; limit 1,265 and 690 ms, better.
- Checked before or after: pictures of the scenarios in all three, and the process counter
  against `strace` for one later message, equal in all six checks (T3 Code 50 and 101,
  `f734f05a` 15 and 27, `634d0800` 15 and 27 for one and 14 repositories).
- T3 Code against itself shows no clear difference in any row. With the second T3 Code series in
  the place of the first, three rows change from unclear to better (`send-new-1`,
  `cpu-idle.1-chat`, `written-idle.8-chats`) and none changes otherwise.

Of 76 rows against T3 Code, Concordia is better in 53, unclear in 20 and worse in 3.

## What changed in how steps are counted

The way to every button is the same as last time: no step of a scenario had to be adapted in either
app. What Concordia does now counts by the same rules:

- **After being away** a panel at the lower right lists one line for each finished turn. The goal
  was always that each result and the open question have been visible, so one click reaches it. The whole answers are still further up and take scrolling.
- **Typing starts the agent** for Codex and Claude in a used chat. That work moves before Enter and
  is not in the time after it. It still costs, see below.
- **Going back and forth** between waiting questions at the top right of the card is not used: the
  list behind the bell is as short.
- **The limit** needs no step and no longer waits for a timer: 529 ms, 1,965 ms before.

Changes to the harness: a third column, runs that can go on after a stop, the new rows, one file
takes runs of one machine only, and reading the server's memory after each of the 60 turns.

## The first message after a start

Milliseconds from Enter until the agent has the message, 10 runs each.

| Agent and chat           | T3 Code | Older Concordia | Concordia | Against T3 Code | Against the older |
| :----------------------- | ------: | --------------: | --------: | :-------------- | :---------------- |
| Codex, used chat, typed  |     297 |             274 |       178 | better          | better            |
| Codex, used chat, pasted |     356 |             291 |       229 | better          | better            |
| Codex, new chat, typed   |     585 |             481 |       440 | better          | unclear           |
| Codex, new chat, pasted  |     580 |             525 |       417 | better          | better            |
| ACP, used chat, typed    |     322 |             369 |       280 | unclear         | better            |
| ACP, used chat, pasted   |     316 |             367 |       277 | unclear         | better            |
| ACP, new chat, typed     |     510 |             483 |       410 | better          | unclear           |
| ACP, new chat, pasted    |     546 |             507 |       430 | better          | better            |

Only the first line has the early start. Pasting, a new chat and every agent other than Codex and
Claude get nothing from it; those rows are other work on the server.

## Memory, processes and idle time, one chat

| What                                     | T3 Code | Older Concordia | Concordia | Against T3 Code | Against the older |
| :--------------------------------------- | ------: | --------------: | --------: | :-------------- | :---------------- |
| Server memory after the start            |  350 MB |          351 MB |    311 MB | better          | better            |
| during 60 messages, middle               |  541 MB |          481 MB |    383 MB | better          | better            |
| during 60 messages, most                 |  714 MB |          612 MB |    396 MB | better          | better            |
| 10 seconds after them                    |  357 MB |          331 MB |    292 MB | better          | better            |
| after ten idle minutes                   |  374 MB |          345 MB |    300 MB | better          | better            |
| Programs for one message, one repository |      51 |              16 |        16 | better          | unclear           |
| Programs for one message, 14             |      99 |              25 |        26 | better          | unclear           |
| Processor time, one message              |  1.48 s |          1.15 s |    1.00 s | better          | unclear           |
| Programs in ten idle minutes             |      24 |               3 |         1 | better          | better            |
| Processor time in ten idle minutes       |  4.34 s |          4.34 s |    2.68 s | better          | better            |

The reading 10 seconds after the work depends on whether V8 has just collected: single runs reached
589 MB in T3 Code, 685 MB in its second series, 619 MB in the older Concordia and 394 MB in this one.

## Where Concordia is worse

| Row                           | T3 Code | Older Concordia | Concordia | Worse than         |
| :---------------------------- | ------: | --------------: | --------: | :----------------- |
| `window-memory-start.1-chat`  |   48 MB |           48 MB |     56 MB | both               |
| `window-memory-start.8-chats` |   50 MB |           50 MB |     58 MB | both               |
| `cold-codex-unsent-agents`    |       0 |               0 |         1 | both               |
| `reload-to-typing`            | 1660 ms |         1454 ms |   1819 ms | older; T3: unclear |
| `window-memory-hour.8-chats`  |   73 MB |           72 MB |     74 MB | older; T3: unclear |

**The page's memory and the reload have one cause.** Since `fd7e6d7c` five files of the page start
with `//# allFunctionsCalledOnLoad`, so V8 compiles all their functions at once. A heap snapshot
shows the extra memory as compiled code, not as chats. The same build without that line, taking
turns with it (`compile-comment.json`): page memory 49.4 MB instead of 57.1, and a reload with an
empty cache was faster in 8 of 8 pairs, by 65 to 450 ms. That commit named the memory as the price
of a faster start with a filled cache, which it measured at 4 to 7%. This comparison does not show
that gain: `start-to-typing` is unclear against the older version. V8 probably drops unused code later:
after 60 turns the page of one chat held 66 MB in 5 runs and 74 MB in the other 5.
_Smallest change:_ take the line off again in `apps/web/vite/compileHints.ts`, or keep it only on
the files for which a start with a filled cache proves faster than its reload is slower.

**The agent for words never sent** is the price of the early start. By the code, which was
read and not measured, it is closed after two idle minutes, or eight while its chat is on screen,
and at most three such agents wait at a time. What a real, unused Codex or Claude takes in memory was not measured. _Smallest change:_ close an agent that was started early
as soon as the message field is empty again.

These rows lean against Concordia without being clear, and are no result either way:
`reload-to-typing` against T3 Code (+10%), `key-to-letter` (+6%, 8.8 and 9.4 ms),
`away-one-turn.ms` (+5%), `done-14` (+2%), the page's memory after 60 turns (+6% with one chat, +1% with eight) and the 10 starts on the second machine (+7%).

## What cannot be compared fairly

- **Real agents.** No provider, model or network was used. Left out: how long real Codex or Claude
  take to start, what they answer, what loading an old session costs, and what a turn costs in
  tokens. The stand-ins start in a fraction of a real agent's time, so the gain of an early start and its waste are probably both larger in life.
- **What a summary is worth.** In `fresh-chat` Concordia hands over a summary and T3 Code a pointer
  to the old chat. Which one leads to better work needs a real model.
- **Steps are not minutes.** A script does not read or think. In `limit` T3 Code's time is three
  steps without a pause, so a person takes longer; in Concordia nobody has to act.
- **Idle checks.** Concordia stops some checks while nobody touches the window, T3 Code goes on. Less
  work is also older information for somebody who only watches.
- **The desktop apps, Windows and macOS** were not measured. Both apps ran as a server with a page
  in headless Chromium, without a graphics card.

## What a critic could attack

- The comparison was written and run by the people who make Concordia. The scenarios are ones that
  Concordia worked on, and `processes-wait`, `database-…` and `written-…` come from its own guard
  against getting slower. The list is fixed and every row is shown, but T3 Code did not choose any.
- T3 Code v0.1.18 was out by the time this was written. It was not measured.
- The panel after being away shows the first line of each answer. The scripted agent always puts
  its result there. A real agent that opens with something else would need scrolling again.
- `limit` needs a second account that was added before. With one account there is nothing to win.
- 10 runs a side on rented virtual machines, on two different ones. With 76 rows, a few clear differences can be chance. The large ones repeat on both machines; the small ones may not.
- The 60 messages follow each other within seconds. An hour of real work gives V8 more pauses to
  collect, so the peaks of T3 Code and the older Concordia may be lower in life.
- Memory is that of the server and what it starts, without agents and without the browser. The
  processor time of the page is not measured.
- `systemd-inhibit` cannot work in this container. Each app tries it again, about once a message,
  and it is in the process counts of all three.
- Some clear differences are too small to matter to a person: `send-1` is better by 29 ms.
