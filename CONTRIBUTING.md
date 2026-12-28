# Contributing

Concordia is an early alpha, and one person looks after it in their free time. An answer can take a while, and a pull request can be declined even when it is good.

## What helps most

- **A bug report** with steps that show the problem. Use the [bug form](https://github.com/dariodaddamio/concordia/issues/new/choose).
- **A fix for a bug.** For anything larger than a small fix, open an issue first and wait for an answer. New features without such an answer are usually declined.
- **Bugs that T3 Code has too** are better reported to [T3 Code](https://github.com/pingdotgg/t3code/issues), after you saw them there. Never report a problem of Concordia to them.

A security problem is no issue: see [SECURITY.md](SECURITY.md).

## Before you post anything

Everything here is public and stays public. Take out keys, sign-ins, pairing links, e-mail addresses, names of private projects, and paths that hold your name, also from logs and pictures.

## Set up

Use Node.js 26.14.0 and pnpm 12.26.0. [Install Concordia](docs/user/install.md#build-it-yourself) says how to get both and the build tools.

```sh
pnpm install --frozen-lockfile
pnpm dev            # the web app
pnpm dev:desktop    # the desktop app
```

Set `CONCORDIA_HOME` to an empty folder when you test, so that your own chats stay out of it. [The development guide](docs/operations/00_development.md) has the rest.

## Send a pull request

1. Solve one problem. Give it a title such as `fix(web): new chats no longer load twice`.
2. Follow [AGENTS.md](AGENTS.md). It holds the rules of this repository for people and for agents.
3. Run `pnpm check:changed` and the tests of the files you touched. The full suite runs on GitHub. For a first pull request, it waits until the maintainer has allowed it.
4. Say what you tried in the app and what you could not check. For a visible change, add a picture of before and after.

You may use a coding agent. You answer for what it wrote: read it, try it, and say that you used one.

Your contribution is under the [MIT license](LICENSE), like the rest. By taking part you accept the [code of conduct](CODE_OF_CONDUCT.md).
