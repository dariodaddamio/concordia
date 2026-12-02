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
| 1 | Remove the module cycles | `ask_bridge`, `connect` and `provider` share neutral contracts; `cargo xtask module-cycles` passes. |
| 2 | Extract `concordia-core` | Non-UI modules move to the new crate, re-exported by `concordia`. Core items the frontend uses become `pub`. Test helpers sit behind a `test-support` feature. The core has no `ratatui` or `crossterm`. |
| 3a | Move hit areas and pointer state | Done: the frontend owns hit areas and pointer state in `Hits`. |
| 3b | Remove frontend types from `App` | Done: state stores neutral geometry, selection, and transcript style data. Ratatui drawing caches stay with the frontend. |
| 3c | Stop drawing from changing state | Done: draw takes shared `App`; frontend geometry and caches are updated in `Hits` or an explicit pre-draw update. Scroll requests remain in `App`, while concrete on-screen offsets are resolved in frontend state. |
| 3d | Use semantic actions | Input uses semantic `Action` values, including the `apply_picker_selection` `Hits` parameter. |
| 3e | Move `App` into `concordia-core` | The core owns `App` and has no `ratatui` or `crossterm` dependency. |

Every slice keeps `cargo build`, `cargo clippy --all-targets` and the full `cargo test` green,
including `tests/tui_journeys.rs` and `tests/no_comments.rs`.
