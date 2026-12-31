# Development

Use Node.js 26.15.1 and pnpm 12.26.0. Install dependencies with pnpm install --frozen-lockfile.

Run pnpm dev for the server and its proxied web client. Run pnpm dev:desktop for Electron. The standalone server defaults to port 3873, and the development web and server defaults are 45733 and 43773.

Run pnpm build:desktop and then pnpm dev:desktop --built to use a finished build with the development profile. It starts without the Vite dev server and the rebuild watchers, which take more than a gigabyte of memory. Build again and restart to pick up changes. Build in a shell without VITE_HTTP_URL and VITE_WS_URL: a shell inside a running development app has both, and the build would keep that address, so other devices could not connect.

Set CONCORDIA_HOME to an empty scratch directory for first-run tests. Start with --no-seed to keep the profile empty. The default runtime home is ~/.concordia. There a development build keeps its chats, settings and keys in `dev` and an installed Concordia keeps its own in `userdata`, so both can run on one computer. They share the rest of that folder: worktrees, account folders, downloaded tools, caches and the `concordia` command. Do not point a development instance at an existing app profile.

Run pnpm exec effect-tsgo vp lint with the changed source paths. For a package type check, run pnpm exec effect-tsgo tsrs --noEmit -p with its tsconfig.json. Run related tests with pnpm exec vp test run followed by the paths.

To build Electron and the bundled server, run pnpm build:desktop. Windows and Linux artifact scripts are listed in the root package.json.

## Working in public

Every branch, commit, issue and comment is public at once, and copies stay after a deletion.

- Keep notes, plans, briefs for agents and quotes from chats outside the repository, also outside unmerged branches. A branch is not a place to hand something over privately.
- An issue describes the problem for a reader who knows nothing about it. No names, no private repositories, no numbers from somebody's own computer without saying what was measured.
- Look at pictures and recordings before you add them: e-mail addresses, project names, other windows. Take them from `vp run ui`, which shows made-up data.
- Report a security problem as [SECURITY.md](../../SECURITY.md) says, not in an issue.
- A secret that was pushed is no longer secret. Revoke it first, then remove it.
- Workflows for pull requests run code of strangers. They get read rights, no secrets, pinned actions, and never `pull_request_target` or `workflow_run`.
