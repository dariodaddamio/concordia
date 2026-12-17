---
title: Provider terms
description: What each provider's terms allow when you use Concordia, with exact quotes, links and dates.
---

Concordia runs each provider's own unmodified CLI under your own login. The provider handles sign-in, approvals and billing. This page lists what each provider's published text allows. The detailed audit, with code references, is in [docs/provider-terms.md](https://github.com/dariodaddamio/concordia/blob/main/docs/provider-terms.md).

## What is allowed

This section answers one question per row for each provider. **Allowed** and **Not allowed** mean the source says so in the quoted words. **Not stated** means the source does not address it. The row then says what Concordia does. Quotes are short and exact. Every source was re-read on 16 December 2026. Terms change, so follow the link before you rely on a row.

You can use several paid accounts of your own with Anthropic and OpenAI. When one hits its limit, you can continue on the next one, by hand or automatically, with a handoff. Neither provider's terms forbid this. Both forbid sharing an account with another person. For Google Antigravity, forum answers allow switching by hand between your own paid accounts. They exclude automatic switching.

### Anthropic Claude Code

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Nothing on one person holding several accounts. The legal page allows "an end user ... signing in to the unmodified Claude Code binary with their own Claude subscription". Concordia keeps each account in its own `CLAUDE_CONFIG_DIR`. | [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance) | 16 Dec 2026 |
| Use another person's account | Not allowed | "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else. You also may not make your Account available to anyone else." | [Consumer Terms, effective 8 Oct 2025](https://www.anthropic.com/legal/consumer-terms) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia switches with `/use`. Each account signs in through `claude login`. | [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not stated | Nothing on it. Concordia stops at the limit and offers a picker by default. | [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not stated | Nothing on own accounts. The terms bar "bypassing any of our systems or protective measures". Concordia does this only after you turn on same-provider automatic handoff and accept a notice. Each attempt is capped per destination per day. | [Consumer Terms §3](https://www.anthropic.com/legal/consumer-terms) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | On what you send: "you represent and warrant that you have all rights, licenses, and permissions that are necessary". Concordia sends a bounded handoff (see [what a handoff sends](#what-a-handoff-sends)). | [Consumer Terms §4](https://www.anthropic.com/legal/consumer-terms) | 16 Dec 2026 |
| Run unattended or scripted (`claude -p`) | Allowed | "To run Claude Code in non-interactive mode, pass -p". Signed-in runs "still draw from your subscription limits". | [Run programmatically](https://code.claude.com/docs/en/headless), [plan billing](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) | 16 Dec 2026 |
| Run in CI | Allowed | "Quick setup works with the Claude API and Claude subscriptions." Concordia itself does not run in CI. | [GitHub Actions](https://code.claude.com/docs/en/github-actions) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated for a local read | "developers may not collect, store, or intermediate Claude.ai credentials or session tokens". Concordia reads `.credentials.json` locally to show the account and plan label. It does not store or forward the token. | [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) | 16 Dec 2026 |
| Redistribute or host Concordia | Not stated for Concordia | Concordia is MIT and ships no Claude binary. The CLI is "© Anthropic PBC. All rights reserved." Running Claude Code in a product "requires agreeing to our Commercial Terms of Service". | [CLI licence](https://github.com/anthropics/claude-code/blob/main/LICENSE.md), [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance) | 16 Dec 2026 |

### OpenAI Codex

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Nothing on one person holding several accounts. Concordia keeps each account in its own `CODEX_HOME`. | [Terms of Use, effective 1 Jan 2026](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Use another person's account | Not allowed | "You may not share your account credentials or make your account available to anyone else". | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia switches with `/use`. Each account signs in through `codex login`. | [Codex auth](https://learn.chatgpt.com/docs/auth) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not stated | Nothing on own accounts. Concordia stops at the limit and offers a picker by default. | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not stated | Nothing on own accounts. The terms bar using the service to "circumvent any rate limits or restrictions". Concordia does this only after you turn on same-provider automatic handoff and accept a notice, with a daily cap per destination. | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. Concordia sends a bounded handoff. | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Run unattended or scripted (`codex exec`) | Allowed | "Use `codex exec` to run Codex in scripts and CI". | [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) | 16 Dec 2026 |
| Run in CI | Allowed with an API key. ChatGPT sign-in only on trusted private runners | "API keys are the right default for automation". For ChatGPT sign-in in CI: "Do not use this workflow for public or open-source repositories." | [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated | The auth page says "treat ~/.codex/auth.json like a password". Concordia reads `auth.json` locally and decodes the ID token for the email and plan label. It does not store or forward the token. | [Codex auth](https://learn.chatgpt.com/docs/auth) | 16 Dec 2026 |
| Redistribute or host Concordia | Not stated for Concordia | Concordia is MIT and ships no Codex binary. The Codex CLI is under the "Apache License, Version 2.0". For hosting: "App-server authentication has never been permitted for commercial or hosted services." | [CLI licence](https://github.com/openai/codex/blob/main/LICENSE), [App Server](https://learn.chatgpt.com/docs/app-server#auth-endpoints) | 16 Dec 2026 |

### Cursor and Grok Build

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Nothing on one person holding several accounts. The default Cursor home uses native login. Each extra legacy Cursor account uses its own key file. Grok uses its own home. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Use another person's account | Not stated | The terms say "You are solely responsible for maintaining the confidentiality of your account and password". | [Cursor Terms §3](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia switches with `/use`. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not stated | Nothing on own accounts. Concordia stops and offers a picker by default. | [Cursor AUP, updated 11 Aug 2026](https://cursor.com/en-US/acceptable-use-policy) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not stated | Nothing on own accounts. The AUP bars "circumventing, or interfering with Anysphere's subscription, billing, or usage-metering systems, including through direct or automated means". Concordia does this only with the same opt-in and cap as above. | [Cursor AUP](https://cursor.com/en-US/acceptable-use-policy) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. Concordia sends a bounded handoff. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Run unattended or scripted | Allowed | "Use Cursor CLI in scripts and automation workflows." Grok: "Use headless mode for scripts, bots, or other machine-friendly tasks." | [Cursor CLI](https://cursor.com/cli), [Grok headless](https://docs.grok.com/build/cli/headless-scripting) | 16 Dec 2026 |
| Run in CI | Allowed | The CLI page is titled "Run Agents in Terminal, GitHub Actions and Automations & Scripts". Grok covers runs "in scripts, CI, or other automated environments". | [Cursor CLI](https://cursor.com/cli), [Grok headless](https://docs.grok.com/build/cli/headless-scripting) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated | Nothing on it. For extra legacy Cursor accounts, Concordia reads the key file you saved and passes it to the child as `CURSOR_API_KEY`. For Grok it checks only that `auth.json` exists. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Redistribute or host Concordia | Not stated | Nothing on it. Concordia ships no Cursor or Grok binary. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |

### OpenCode backends

OpenCode passes your prompt to whatever backend you configured. For an Anthropic or OpenAI backend, the tables above apply. The rows below cover OpenCode itself and its own hosted plans (Console, Go).

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not allowed to get around limits on OpenCode's hosted plans | Bars anyone who "uses multiple accounts to circumvent usage limits". | [OpenCode Terms of Use, effective 25 Nov 2026](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Use another person's account | Not allowed | Bars making "any account, API key, credentials, or Credits, available to any third party". | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not allowed on OpenCode's hosted plans | Same clause: "uses multiple accounts to circumvent usage limits". | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not allowed on OpenCode's hosted plans | Same clause. | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. Concordia sends a bounded handoff. | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Run unattended or scripted | Allowed | "opencode acp runs OpenCode as an Agent Client Protocol agent". | [OpenCode ACP](https://opencode.ai/docs/cli/acp/) | 16 Dec 2026 |
| Run in CI | Not stated | Nothing found in the pages checked. | [OpenCode ACP](https://opencode.ai/docs/cli/acp/) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated | Nothing on it. Concordia checks only that `auth.json` exists and never opens it. | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Redistribute or host Concordia | Allowed for the client. Not allowed for hosted access | Client: "Permission is hereby granted, free of charge". Hosted: bars anyone who "resells, sublicenses, or otherwise makes the Services ... available to any third party". | [MIT licence](https://github.com/anomalyco/opencode/blob/dev/LICENSE), [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |

### Antigravity (Google)

Concordia has no Antigravity adapter today. Two rows rely on Google developer forum answers, not on the terms. Both answers come from forum members titled "Regular". Neither is flagged as Google staff.

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Allowed (forum answer) | One person may "maintain two separate, fully paid Google AI Pro subscriptions on two different @gmail.com accounts". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436) | 16 Dec 2026 |
| Use another person's account | Not allowed (forum answer) | "each account should only be used by its authorized account holder rather than switching onto another person's subscription". The terms also bar "sharing, pooling, or reselling individual entitlements across multiple users". | [Forum answer, 9 Dec 2026](https://discuss.ai.google.dev/t/policy-clarification-manually-switching-between-two-independently-subscribed-accounts/209838), [Antigravity terms §6](https://antigravity.google/terms/) | 16 Dec 2026 |
| Switch accounts manually | Allowed (forum answer) | "manually switch between them on the same computer", "switched manually through the official sign-in flow". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Allowed (forum answer) | "When you hit your quota on the first account, sign out ... and select your second Google account". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not allowed (forum answer) | The permission applies "without automated account-rotation scripts or third-party tools". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. | [Antigravity terms](https://antigravity.google/terms/) | 16 Dec 2026 |
| Run unattended or scripted | Allowed | "using the Antigravity CLI in headless mode ... is permitted". | [Antigravity terms §6](https://antigravity.google/terms/) | 16 Dec 2026 |
| Run in CI | Not stated | Nothing on CI. | [Antigravity terms](https://antigravity.google/terms/) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not allowed to use them elsewhere | Bars "using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software". Concordia reads no Antigravity files. | [Antigravity terms §6](https://antigravity.google/terms/) | 16 Dec 2026 |
| Redistribute or host Concordia | Not stated | Nothing on redistribution. The terms permit "wrapping it with a third-party user interface (e.g., via agent client protocol)". | [Antigravity terms §6](https://antigravity.google/terms/) | 16 Dec 2026 |

## What a handoff sends

When a chat stops at a usage limit, Concordia can pause for your choice or continue on another account or provider. A fresh destination can receive:

- the interrupted request and supported attachments;
- a map of recent work, capped at 6,000 characters;
- changed or referenced file paths and pointers to the native history;
- pending questions and answers.

The native history files stay on your machine. A later tool call can bring short excerpts from them into a turn. Concordia does not copy the full native session to the destination. Automatic sending does not wait for a review. File tools skip known credential files, and local logs are redacted. These controls do not prove that prompts, attachments or files are free of secrets.

Send work to another provider only if your organization and customers allow that provider to receive the code, prompts and prior output under its data terms. For sensitive work, start a fresh session with a minimal prompt.

## What Concordia does today

- **Limit behaviour.** The default is **Choose when the limit is reached**: Concordia stops and asks. Automatic mode can try another model on the same account or another signed-in account. Same-provider automatic handoff is a separate setting that stays off until you turn it on and accept a notice. Automatic attempts are bounded to four account and model pairs, with a daily cap per destination. An uncertain tool or process result stops automatic replay.
- **Accounts.** Each account has its own CLI home. You switch with `/use`. Sign-in always goes through the provider's own flow.
- **Credential files.** To show an account and plan label, Concordia reads Claude's `.credentials.json` and Codex's `auth.json` locally. It does not store or forward the tokens. For extra legacy Cursor accounts it reads the key file you saved and passes it to that CLI. For Grok and OpenCode it checks only that the login file exists.
- **Antigravity.** There is no Antigravity adapter.
- **Distribution.** Concordia is MIT. The release contains Concordia and its notices, and no provider binaries.

## Planned

- Account and plan labels will come from each CLI's status output instead of token files.
- When Antigravity support is added, its accounts will switch only when you start the switch through the official sign-in. Concordia will not rotate Antigravity accounts automatically.

The full list of open items is under [release blockers](https://github.com/dariodaddamio/concordia/blob/main/docs/provider-terms.md#release-blockers).
