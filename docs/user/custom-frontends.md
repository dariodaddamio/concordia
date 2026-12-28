# Custom frontends on desktop

Use your own version of Concordia's interface in the desktop app, or watch an agent change it live.

> **Only use code you trust.** It runs with your rights, can read your chats and can run commands.

## Choose a frontend

1. Open **View → Use Custom Frontend…**. On Windows and Linux, `Alt` shows the menu.
2. Enter one of these and choose **Trust and Use**:
   - **For live changes**, the **Local** address that `vp run dev:web` prints in a Concordia checkout
   - **For a finished build**, the folder with `index.html`, such as `~/projects/concordia/apps/web/dist`

**View → Restore Bundled Frontend** brings back the normal interface, even if the page is blank.

To see an agent's changes live, send it this:

```text
I want to see your UI edits live in my running Concordia desktop app.
Reuse the Vite server for the worktree you're editing, or start one
with `vp run dev:web` from that worktree's root. Don't start a backend.
Send me the exact Local URL as soon as Vite is ready, and keep Vite
running while you work.
```

## Run your own fork

Start your branch from the tag of your installed version, which **About Concordia** shows. A newer interface can need things that your app does not have. Set up the tools with the [development guide](../operations/00_development.md), then build:

```sh
vp i
cd apps/web
vp build --watch
```

- `index.html` has to be at the top of the build folder, and addresses of files have to start with `/`, such as `/assets/app.js`.
- Keep the hash routing, so that a reload returns to the same chat.
- Don't set `VITE_HTTP_URL` and `VITE_WS_URL`.

## Keep your fork up to date

When Concordia updates, send this to an agent in your fork:

```text
Update my Concordia fork to match the desktop app I have installed,
version <paste version>, following "Keep your fork up to date" in
docs/user/custom-frontends.md. Keep my changes, and tell me about any
conflicts you resolved before I reload.
```

**If you're the agent:**

1. The tag is `v` and the version. If it does not exist, stop and tell the user.
2. Commit or set aside open work, then run `git rebase <tag>`. Keep the fork's intent and use the new APIs. Never push to `upstream`.
3. Run `vp i` and `vp run check`, and fix the errors.
4. Build again the way the user runs the fork, and report the tag and the conflicts.

## Connect over Tailscale or a LAN

On the other computer, run `vp run dev:web --share` for Tailscale, or `vp dev --host <LAN-IP>` in `apps/web`. Enter the address without a path. Compare the fingerprint that Concordia shows with the one in the terminal, and cancel if they differ. Without HTTPS, others in the network can read the source code.
