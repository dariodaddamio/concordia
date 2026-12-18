---
title: Features
description: Shipped Concordia features and the boundary of the current build.
---

Concordia runs chats from supported providers in one Windows app and keeps each chat tied to its provider account and session.

## Provider coordination

- Run Claude Code, Codex, Grok Build, opencode and Antigravity through their supported interfaces.
- Run Antigravity text turns by native conversation ID and query its CLI for model and quota data.
- Configure explicit provider, account, model and effort defaults for delegation roles.
- Delegate work through the `agents` MCP tool and inspect provider-native and delegated runs in
  the Agents view with `Ctrl+G`. Choose **Expand** on a worker receipt to see run and worktree
  details.
- Continue a task on another configured account after a structured provider usage-limit signal.
  The default policy asks before handoff and role-configured fallback models are tried first.
- Keep provider authentication, native sessions, tools, approvals and model catalogs owned by
  each provider.
- Pass provider homes and working folders to providers as plain Windows paths, without the
  `\\?\` prefix. A failed turn writes its last five provider error lines to `concordia.log`.
- Discover ACP slash commands from the selected session,
  including updates before the first prompt. Empty lists remove provider suggestions, and
  stale shared-command choices cannot invoke a removed command.

## Context and continuity

- Build bounded handoff maps with explicit provider, account, project and session identity.
- Include exact pointers into provider history, structured file and Git state, command results,
  the last error and the previous agent's bounded reply.
- Read user-requested ranges from provider-owned session sources without model summarization.
- Refer to another chat with `@chat` when the command is available.

## Chat and project work

- Open the provider picker directly from Home during onboarding. Home's footer changes with the
  selected row, including when Enter expands a folder or opens a chat.
- Read short Concordia release notes on Home, in `/whats-new`, and when reviewing an update.
  Longer notes wrap, and the update and release-notes panels scroll.
- Keep projects in the Projects panel and show delegated and provider runs in the Agents panel.
- Keep multiple chats in tabs with background, close and resume behavior.
- Home and `/resume` group recent active chats by the same project, including chats moved
  with the Home chat actions. The resume picker shows each project's chat count.
- Home skips recent chats that Doctor reports as
  unopenable, and the header account picker respects hidden accounts.
- Show provider questions and approvals in Needs attention without replaying uncertain actions.
- Start question cards with the prompt, show a short session ID alongside it, and keep the full
  ID below in secondary text. While a question is open, the turn status says it is waiting for your answer.
- The footer shows the keys for answering the active question or cancelling the turn.
  The composer shows when it is paused for an answer or ready for a follow-up draft.
- Offer steering or queueing text during a Codex app-server
  turn. Confirm against the exact thread/turn before clearing the draft; never retry uncertain input.
- Read usage from the `cursor-agent` account's local usage screen without sending a model prompt.
- Default Claude to its question-capable stdio adapter,
  preserving explicit off. Declare owned host/question capability for Habena context.
- Keep each Claude chat on one live process, so background Bash, Monitor and agent work outlives
  the turn. When that work finishes, Claude's own follow-up appears as a new turn, and the header
  shows how many background jobs are still running.
- Expose `ask_user` in default Cursor sessions through a
  session-local plugin. Preserve pending clarifications and partial replies across restart and
  chosen agent handoff; keep the original source visible and native approvals bound to their run.
- Queue completed clarification replies after successful recovery storage, even when another
  question bundle remains open. Keep input editable and show an explicit error if saving fails.
- Run a per-chat PowerShell terminal, preview files with `/open`, and edit through the built-in
  editor. The Open picker shows the project or folder name. Use `F4` on a file for actions
  such as copying its full path.
- Use `/doctor` to check the same signed-in accounts shown in `/use` and get a next step for
  each problem.
- Render Markdown, Mermaid diagrams, images and attachment previews.
- Keep failure details expandable under the turn's provider header.
- Open the permissions menu above the chat footer chip, clearing the covered transcript rows and
  keeping the draft visible on the left.
  In Settings, the menu opens next to its value and leaves nearby content visible outside the popup.
- Show live provider usage, model and effort controls, taskbar status and Windows notifications.
- Show usage loading in the Home usage pane. The `/usage` view covers the transcript while open.
- Clear covered rows across the chat pane when account, model or effort menus open from the header.
- Open quiet-turn options beside the visible notice, or near the composer when the notice is offscreen.
- Show countdowns for quota resets less than 24 hours away and dates for later resets. For Grok Build,
  show API usage as usage-based when on-demand billing is enabled.
- Support `@chat` references and the `/model` command for active provider models.
- Connect local Harness and memory extensions through `/harness`, `/skills` and `/hooks`.

## Safety and release integrity

- Run provider CLIs under the user's accounts with explicit account and session bindings.
- Keep Plan, Ask, Edit and Full behavior visible at the Concordia boundary while
  provider-native approval behavior remains authoritative.
- Keep memory reads local, bounded and explicit. Do not use a hosted memory backend or resident
  inference model.
- The release workflow generates SHA-256 checksums and GitHub Actions build-provenance attestations.
- Support optional Grok Bot routines through a Credential Manager-backed webhook and a localhost
  callback that accepts only bounded results for runs Concordia started.

## Intended direction

The following items are direction, not shipped features: fully dockable per-chat layouts,
embedding the user's editor, Asset Lab, browser-to-chat feedback, custom tool panels, shared named
terminals, `/skills` editing and propagation, multiple projects in one chat, and provider-history
deletion.
