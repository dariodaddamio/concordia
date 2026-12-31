# Handoff map

Gives a model the map of a long chat and nothing else, and asks what was agreed: rules, decisions, rejected ideas, open work, what is done, and whether an order in quoted foreign text holds. It also asks for working knowledge that only the commands and their output show: where things are, errors and their cause, how something is done, and what a check showed. With `--before` it also asks about the map of an earlier commit, from a checkout of it.

## Run

```sh
cd evals
pnpm handoff-map --case bug-hunt --out runs/check
git worktree add ../../before <commit>
pnpm handoff-map --before ../../before --out runs/map
```

- It uses your local Claude Code login. No model writes any part of a map; `--reader` (default `sonnet`) answers and grades. The grader does not know which map an answer comes from.
- The checkout for `--before` needs its dependencies (`vp i`).
- A run writes every map, `results.json` and `summary.md`. Another run into the same folder adds its cases.
- What it spent stands at the end of the summary. Try one chat first.

The grading is a model's, so read the wrong answers in `results.json` before you trust a small difference.

## Cases

`cases/` holds eight made-up chats of 42 to 48 turns, each with 14 questions, ten of them about facts settled before the last five turns. `cases.ts` says what each is about. A mid-size model wrote the chats, and a larger one wrote the questions. Between the turns stand routine ones without anything to remember, because a short chat fits into the map as it is.

`work-<id>.json` holds the commands of each chat with their output, and eight questions about them.

To add a case, add its plot to `cases.ts` and run `pnpm handoff-map:make-cases --case <id>`, then the same with `--work <id>`. It costs about 200,000 tokens. Read the result before you commit it: every name must be invented and every address an `example.com` one. Claude Code tells the model the email address of your account, and it can turn up in a chat, so search for it.
