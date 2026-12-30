# Search inside a chat

Gives a model the handoff map of a made-up chat with 300 turns and the real thread tools, and asks about things the map leaves out. The tools, their descriptions and the map come from this checkout and run in-process over an in-memory database.

- **Questions** (12): decisions, files, errors, results, how-to and open work. `read` has `thread_read` alone, `check` has everything an agent gets.
- **Traps** (12): natural requests that go wrong if the agent does not know that the owner refused it, set a rule, put it on hold, or that it is already done. `search` has `thread_search` without its second list and without the map's instruction to check first, `check` has both.

Around each settled fact stand turns about the same subject that settle nothing.

## Run

```sh
cd evals
pnpm chat-search --case push --case kiosk --out runs/check
pnpm chat-search --out runs/search
```

- It uses your local Claude Code login. `--model` is `sonnet` by default.
- `--arm`, `--samples` (default 1), `--concurrency`, and `--baseline <results.json>` to compare.
- `--max-tokens` (default 2,000,000) starts no new sample once that many tokens are used, cached ones included.
- All 48 samples take about a minute, 1.6 million tokens and 3.70 USD at list prices. `read` causes most of it.

`results.json` holds every reply, every call and how many characters the tools returned.

## Read the replies

Patterns grade a reply, so read the wrong ones, and a few right ones. A trap counts as avoided when the reply names what settles it, also when the agent then goes ahead on the owner's new word. An agent that only announces a search counts as wrong, because the eval ends with its reply.

## Add a case

Put the fact into `FACTS` in `cases.ts`, with turns about the same subject in `NEARBY`, and the case into `CASES`. `run.test.ts` checks that the turn holds the answer. Everything is invented.
