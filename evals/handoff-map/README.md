# Handoff map

Gives a model the map of a long chat and nothing else, and asks what was agreed: rules, decisions, rejected ideas, open work, what is done, and whether an order in quoted foreign text holds. It also asks for working knowledge that only the commands and their output show: where things are, errors and their cause, how something is done, and what a check showed. It compares maps:

- `before`: the map and brief of an earlier compatible commit, when you name a checkout of it
- `A`: today's map without a brief
- `B`: the same map with a brief that a model wrote four turns before the switch
- `B after a break`: the brief was written after the last turn, while the chat was quiet and its context far from full. Without that brief, a break gives map `A`.
- `B after 3 switches`: each brief reads only the turns since the last switch and the brief before it, as in a chat too long to read whole

## Run

```sh
cd evals
pnpm handoff-map --case bug-hunt --out runs/check
git worktree add ../../before <commit>
pnpm handoff-map --before ../../before --out runs/map
```

- It uses your local Claude Code login. `--model` (default `haiku`) writes the briefs, `--reader` (default `sonnet`) answers and grades. The grader does not know which map an answer comes from.
- The checkout for `--before` needs its dependencies (`vp i`).
- A run writes every map, `results.json` and `summary.md`. Another run into the same folder adds its cases.
- All eight chats take about a minute and a half, 2.5 million tokens and 7.50 USD at list prices. One chat takes an eighth of that.

The grading is a model's, so read the wrong answers in `results.json` before you trust a small difference.

## Cases

`cases/` holds eight made-up chats of 42 to 48 turns, each with 14 questions, ten of them about facts settled before the last five turns. `cases.ts` says what each is about. A mid-size model wrote the chats, and a larger one, which never writes a brief, wrote the questions. Between the turns stand routine ones without anything to remember, because a short chat fits into the map as it is.

`work-<id>.json` holds the commands of each chat with their output, and eight questions about them.

To add a case, add its plot to `cases.ts` and run `pnpm handoff-map:make-cases --case <id>`, then the same with `--work <id>`. It costs about 200,000 tokens. Read the result before you commit it: every name must be invented and every address an `example.com` one. Claude Code tells the model the email address of your account, and it can turn up in a chat, so search for it.
