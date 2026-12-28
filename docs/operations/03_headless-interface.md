# See and use the interface without a window

`vp run ui` starts this checkout's app with made-up data and lets an agent look at it and use it. It opens no window and takes no focus. Its data folder and ports are its own, so a Concordia you use on the same computer is not touched, and several checkouts can run it at once.

```sh
vp run ui                                                     # picture and readable page of a new install
vp run ui --state question 'click button "UI flexibility 2"' "press Enter" "shot answered"
vp run ui --state limit --size 390x844 --theme dark --language de "shot limit"
```

`vp run ui --help` lists the states and steps. Pictures are saved in `.concordia/ui/pictures`, and new console errors are printed after the steps. A failed step ends the command with exit code 1 and a picture of that moment.

## Keep it open while you change code

Start it as a background task of your harness, then send steps from any shell in the same checkout:

```sh
vp run ui --keep --state chat      # background task; wait for "Ready"
vp run ui "shot before"
# change a component; the page updates by itself
vp run ui "shot after" "compare before after"
vp run ui --stop
```

It stops with the shell that started it, when its server or web client ends, and after 10 idle minutes. Do not start it with `&` in a shell that ends right away. A process beside it removes its programs and data even when it is killed.

Read the page with `tree`, then act on names or on refs such as `e12`. A ref is valid until the next `tree`. After a change, `wait <new text>` before `shot`, so the picture is not of the old page.

## Development or `--built`

The default serves the source through Vite. `--built` serves a finished web build. Measured on a 4-core Linux container with one chat:

|                            | Default      | `--built`                      |
| -------------------------- | ------------ | ------------------------------ |
| Start, first time          | 20 s         | 34 s                           |
| Start, later               | 14 to 16 s   | 6 to 7 s                       |
| See a changed component    | 1 to 2 s     | 34 s, a new build              |
| Memory of all its programs | about 2.3 GB | about 1.5 GB                   |
| Memory while it builds     | none         | about 6.3 GB for half a minute |

The default is the development way because looking at a change is what this is for, and each change would cost `--built` a build. Use `--built` when the web code stays as it is and you want less memory, or to check what users get. On a computer with little free memory, use `--built`, and build when nothing else is running, because the build itself needs the most. Stop a kept app when you are done.

## Pictures for the docs

The `showcase` state is made for pictures that strangers see: ten chats in four projects, on two Claude accounts and one Codex account.

```sh
vp run ui --built --state showcase --size 1440x900 --scale 2 "shot hero"
```

- `--built` leaves out the `Dev` label.
- Its chats are in `scripts/ui/showcase/chats.ts`. Stand-ins for `claude` and `codex` play them, so limits, account changes and questions come from the app itself.
- The pages behind its pictures are in `scripts/ui/showcase/pages`. After a change to one, save its picture as `.webp` beside it, 800x500 at scale 2.

## Limits

- It shows the web client. The desktop shell, its menus and native windows are not in it.
- Stand-in agents replay recordings. They do not answer what you write.
- On Windows it was tried once, in the development way, on a laptop with 12 GB of memory and about 3 GB free. The first picture took about 95 s with warm caches. No window opened and nothing kept running after a kill, but the page crashed at the next step for lack of memory.
- It needs a headless Chromium, Chrome or Edge and says how to install one. `CONCORDIA_UI_BROWSER` names another executable.
- React errors in the console can come from the app's development mode. Check with `--built` before you call one a bug for users.
- To keep a check as a test, write a [scenario](../internals/15_testing.md#scenarios).
