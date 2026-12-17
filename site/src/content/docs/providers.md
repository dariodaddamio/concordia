---
title: Providers
description: Provider boundaries and current integrations.
---

Concordia starts official provider tools under your accounts. Provider tools own login, native sessions, tools, model catalogs and native approval behavior. Concordia stores explicit provider and account identities and passes only the context needed for a user-started turn.

| Provider | Transport | Current boundary |
| --- | --- | --- |
| Claude Code | Agent SDK stream-json | Native login and session behavior remain with Claude Code. |
| Codex | App Server or standard CLI | Native thread identity and approvals remain with Codex. |
| Grok Build | `cursor-agent` standard CLI or ACP, with `grok agent stdio` as the fallback | ACP capabilities come from the active session. |
| opencode | Agent Client Protocol | ACP capabilities and model metadata come from the active session. |
| Antigravity | `agy` print mode with stream-json | Text turns and resume by conversation ID. |
| Grok Bot | Webhook and localhost callback | Concordia starts a registered routine and accepts one bounded callback. |

## Claude Code

Concordia launches the unmodified Claude Code executable. Sign in through Claude's own flow. Native session IDs are required for resume. Provider commands that Claude advertises pass through its stream-json input.

## Codex

Concordia uses Codex app-server when the installed version supports the required protocol. It binds turns to the explicit thread ID and maps native questions and approvals into the existing interaction UI.

## Grok Build

`/use add grok-build` connects a Grok Build account. Concordia prefers `cursor-agent` and uses `grok agent stdio` for accounts with a Grok CLI home. Saved Cursor and Grok accounts appear in the same list and keep their IDs and homes. The model picker and `/usage` use `cursor-agent` account data when available.

## opencode

Concordia launches opencode through its ACP transport. Provider-run records remain visible in
the Agents view, and provider model and usage metadata stays unknown when opencode does not
report it.

## Antigravity

Run `winget install Google.AntigravityCLI` if `/doctor` reports that `agy` is missing. Concordia also finds the standard Windows installation under `%LOCALAPPDATA%\agy\bin` without a PATH entry. The built-in account uses your real profile. `/use add antigravity` opens native sign-in in an isolated profile. Tools agy starts for an added account inherit `USERPROFILE` on Windows or `HOME` on Unix, so Cargo, rustup and npm can miss settings and toolchains in your real profile.

Refresh `/model` to query `agy models`. `/usage` shows the shared weekly limit and reset time reported by `agy usage --json`. Concordia resumes by exact conversation ID. Use `/terminal native` to read earlier messages or respond to interactive approvals. Use `agy mcp` to manage Antigravity's MCP servers in `.gemini/config/mcp_config.json` under the selected profile.

agy 1.5.30 captures cover an authenticated first turn, a workspace write, a resumed turn, the model catalog, quota, and sign-in status. Ask print turns use Concordia's idle notice and stay open for cancellation. Interactive approvals, resume with an unknown ID, and sign-in to an added account still need a live check.

## Grok Bot

Grok Bot is a cloud assistant rather than a local CLI. Concordia posts a task to a registered routine webhook. A user-run tunnel can expose the localhost callback. The callback accepts only a Concordia-generated run ID, a bounded payload and a bearer token.
