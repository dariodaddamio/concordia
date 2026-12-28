# Page list

Gives a Claude model a small page in a real Chromium and the real `preview_snapshot`, `preview_act` and `preview_wait_for` tools, and checks whether it solves the task. It also records how much page text the model read.

## Run

```sh
cd evals
pnpm page-list --case tile --samples 1 --out runs/check
pnpm page-list --model sonnet --out runs/sonnet --baseline runs/earlier/results.json
```

- It uses your local Claude Code login and Playwright's Chromium.
- `--samples` defaults to 3, `--concurrency` to 3, `--model` to `haiku`. Repeat `--case <id>` for several cases.
- A run writes `results.json` and `summary.md`. For a baseline, run the same command in a checkout of the earlier commit. If that commit has no page list, remove the `registerPageListEngines` import and call there.
- A run of all cases with 3 samples takes about 5 minutes. `summary.md` says what it cost.

The pages have one difficulty each: a control without a name, a chart on a canvas, a dialog, a frame, a hover menu, a long page, a virtual list. They are made up, so a good score says nothing about real sites.

## Add a case

Add it in `cases.ts` with a prompt, the page body, the accepted answer in lower case and, for an action, the end state. A case counts as right only when both hold. `run.test.ts` covers the grading.
