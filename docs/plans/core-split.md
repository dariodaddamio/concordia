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

The existing `concordia` crate becomes the core. The frontend moves out into a new
`crates/concordia-tui` crate, which owns `tui/` and the `concordia` binary. `ratatui` and
`crossterm` leave the core's dependencies, so the compiler enforces the boundary.

Moving the frontend out moves about 66k lines. Moving the core into a new crate would move
about 66k lines and every provider test path, for the same guarantee.

## Slices

| # | Slice | Result |
| --- | --- | --- |
| 1 | Remove the module cycles | `ask_bridge`, `connect` and `provider` share neutral contracts; `cargo xtask module-cycles` passes. |
| 2 | Extract `concordia-tui` | `tui/` and the binary move to the new crate. Core items the frontend uses become `pub`. Test helpers sit behind a `test-support` feature. The core has no `ratatui` or `crossterm`. |
| 3+ | Move `App` into the core | The frontend owns layout, hit maps, hover, pressed state and pointer shape. The core takes semantic actions, emits events and exposes a view model. Drawing no longer mutates state. Planned in detail after slice 2. |

Every slice keeps `cargo build`, `cargo clippy --all-targets` and the full `cargo test` green,
including `tests/tui_journeys.rs` and `tests/no_comments.rs`.
