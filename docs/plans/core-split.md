# Core split

Step one of the [iced plan](decisions.md): separate application state and logic from the
ratatui frontend so that an iced frontend can sit on the same core. Behaviour does not change in
any slice.

## Current state (main at `6b26704`)

| Area | Lines | Notes |
| --- | ---: | --- |
| `crates/concordia/src` outside `tui/` | 65,767 | No `ratatui` or `crossterm` imports. Only `main.rs` depends on `tui/`. |
| `crates/concordia/src/tui/` | 65,973 | Holds the frontend and also `App`, the application state. |

`App` (`tui/app/state.rs`) mixes frontend data into application state:

- 23 `Rect` hit areas in `Areas`;
- ratatui `Color` and `ListState` in state types;
- pressed, hover and click-timing fields.

Drawing takes `&mut App` and changes state: hit areas, caches, scroll, caret. `app.areas` appears
172 times in 21 files.

## Seam

The non-UI modules move into a new `crates/concordia-core` crate, which has no `ratatui` or
`crossterm` dependency, so the compiler enforces the boundary. The `concordia` package keeps
`tui/`, the binary and the integration tests, and its library re-exports the core
(`pub use concordia_core::*`), so existing `crate::provider` and `concordia::store` paths keep
working.

The `concordia` package stays the frontend because CI, the release workflow, the version source and
17 integration tests that drive the binary (`CARGO_BIN_EXE_concordia`) are keyed to it.

## Slices

| # | Slice | Result |
| --- | --- | --- |
| 1 | Remove the module cycles | Done: `ask_bridge`, `connect` and `provider` share neutral contracts; `cargo xtask module-cycles` passes. |
| 2 | Extract `concordia-core` | Done: non-UI modules moved to the new crate, re-exported by `concordia`. Core items the frontend uses become `pub`. Test helpers sit behind a `test-support` feature. The core has no `ratatui` or `crossterm`. |
| 3a | Move hit areas and pointer state | Done: the frontend owns hit areas and pointer state in `Hits`. |
| 3b | Remove frontend types from `App` | Done: state stores neutral geometry, selection, and transcript style data. Ratatui drawing caches stay with the frontend. |
| 3c | Stop drawing from changing state | Done: draw takes shared `App`; frontend geometry and caches are updated in `Hits` or an explicit pre-draw update. Scroll requests remain in `App`, while concrete on-screen offsets are resolved in frontend state. |
| 3d | Use semantic actions | Not started. Target: input uses semantic `Action` values, including the `apply_picker_selection` `Hits` parameter. Parts below. |
| 3e | Move `App` into `concordia-core` | Not started. Target: the core owns `App` and has no `ratatui` or `crossterm` dependency. Parts below. |

Every slice keeps `cargo build`, `cargo clippy --all-targets` and the full `cargo test` green,
including `tests/tui_journeys.rs` and `tests/no_comments.rs`.

## Remaining parts (planned 2026-12-12, none started)

`App` is `tui/app/state.rs`, with `impl App` blocks in about 25 `tui` modules. Input enters through
7 `handle_key`/`handle_mouse` pairs that take crossterm events and `Hits`. Each part is one PR that
fits one worker, with before and after shots from `scripts/audit-shots.ps1`.

| Part | Scope | Done when |
| --- | --- | --- |
| 3d-1 | Add `core::action::Action` and `App::apply(Action)`; port picker selection | `app/pickers.rs` has no `Hits` |
| 3d-2 | Composer: typing, history, submit, paste, slash palette | composer paths take no `KeyEvent` |
| 3d-3 | Transcript and navigation: scroll, Home/Chat, tabs, Ctrl+E/K/G/T, F1 | same |
| 3d-4 | Home (`landing.rs`) | its `handle_*` only map events |
| 3d-5 | Panes: workspace, workers, queue | same |
| 3d-6 | Questions and modal | no `KeyEvent` in `App` methods; a test enforces it |
| 3e-1 | Move pure sub-states (continuation, session UI, queue, checkpoint, chat ownership) | they compile in core |
| 3e-2 | Move pickers, slash and login logic | same |
| 3e-3 | Move `App` and the remaining `impl App` blocks; `Hits` stays in the frontend | core has `App` |
| 3e-4 | A test asserts the core has no `ratatui` or `crossterm`; delete this file | plan file removed |

After 3e: the owner picks the first iced screen and approves visual options; then the iced shell,
one screen per slice, and last the grid renderer is deleted.
