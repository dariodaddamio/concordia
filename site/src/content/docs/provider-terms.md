---
title: Provider terms
description: What each provider's terms allow when you use Concordia, with exact quotes, links and dates.
---

Concordia runs each provider's own unmodified CLI under your own login. The provider handles sign-in, approvals and billing. This page lists what each provider's published text allows. The detailed audit, with code references, is in [docs/provider-terms.md](https://github.com/dariodaddamio/concordia/blob/main/docs/provider-terms.md).

## What is allowed

This section answers one question per row for each provider. **Allowed** and **Not allowed** mean the source says so in the quoted words. **Not stated** means the source does not address it. Where two sources differ, or the answer depends on the use, the status says so. The row then says what Concordia does. Quotes are short and exact. Every source was re-read on 16 December 2026. Terms change, so follow the link before you rely on a row.

Anthropic's and OpenAI's terms do not mention one person holding several paid accounts. Both forbid sharing an account with another person, and both contain general clauses against bypassing limits or protective measures, quoted in the rows below. Concordia supports continuing on your own next paid Anthropic or OpenAI account, by hand or with opt-in automatic handoff. OpenCode's hosted plans bar using several accounts to get around usage limits. For Google Antigravity, only forum answers from members who are not Google staff address several accounts, and they do not fully agree.

### Anthropic Claude Code

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Nothing on one person holding several accounts. The legal page does not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". Concordia keeps each account in its own `CLAUDE_CONFIG_DIR`. | [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance) | 16 Dec 2026 |
| Use another person's account | Not allowed | "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else. You also may not make your Account available to anyone else." | [Consumer Terms §2, effective 8 Oct 2025](https://www.anthropic.com/legal/consumer-terms) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia switches with `/use`. Each account signs in through `claude login`. | [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not stated | Nothing on it. By default Concordia pauses at the limit and asks (`/config`: **When a limit is reached** is **Pause and ask**). | [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not stated | Nothing on own accounts. §3 bars "bypassing any of our systems or protective measures". The legal page says "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." Concordia does this only after you turn on **Continue on another account of the same provider** in `/config`. That switch records that you accept the provider's terms and also sets **When a limit is reached** to automatic. Each destination gets at most 3 automatic handoffs a day by default. | [Consumer Terms §3](https://www.anthropic.com/legal/consumer-terms), [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | On what you send: "you represent and warrant that you have all rights, licenses, and permissions that are necessary". Concordia sends a bounded handoff (see [what a handoff sends](#what-a-handoff-sends)). | [Consumer Terms §4](https://www.anthropic.com/legal/consumer-terms) | 16 Dec 2026 |
| Run unattended or scripted (`claude -p`) | Allowed | "To run Claude Code in non-interactive mode, pass -p". Signed-in runs "still draw from your subscription limits". | [Run programmatically](https://code.claude.com/docs/en/headless), [plan billing](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) | 16 Dec 2026 |
| Run in CI | Allowed | "Quick setup works with the Claude API and Claude subscriptions." Concordia itself does not run in CI. | [GitHub Actions](https://code.claude.com/docs/en/github-actions) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Unresolved | "developers may not collect, store, or intermediate Claude.ai credentials or session tokens". The page does not say whether a local read counts. Concordia reads `.credentials.json` (or `credentials.json`) in the account's `CLAUDE_CONFIG_DIR`, checks that the access token is not empty, and takes the email, plan and account ID. It also reads `.claude.json` for the email, plan and organization name. It does not store or forward the token. | [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) | 16 Dec 2026 |
| Redistribute or host Concordia | Local open-source app: Not stated. Running Claude Code in a product or hosted service: needs Commercial Terms | "preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service". Conditions include "The Claude Code binary must not be modified" and "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf." The CLI is "© Anthropic PBC. All rights reserved." Concordia is MIT, ships no Claude binary and runs the user's installed CLI locally. | [Claude Code legal](https://code.claude.com/docs/en/legal-and-compliance), [CLI licence](https://github.com/anthropics/claude-code/blob/main/LICENSE.md) | 16 Dec 2026 |

### OpenAI Codex

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Nothing on one person holding several accounts. Concordia keeps each account in its own `CODEX_HOME`. | [Terms of Use, effective 1 Jan 2026](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Use another person's account | Not allowed | "You may not share your account credentials or make your account available to anyone else". | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia switches with `/use`. Each account signs in through `codex login`. | [Codex auth](https://learn.chatgpt.com/docs/auth) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not stated | Nothing on own accounts. By default Concordia pauses at the limit and asks. | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not stated | Nothing on own accounts. The terms bar: "Interfere with or disrupt our Services, including circumvent any rate limits or restrictions". Concordia does this only after you turn on **Continue on another account of the same provider**, with the same daily cap per destination. | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. Concordia sends a bounded handoff. | [Terms of Use](https://openai.com/policies/terms-of-use/) | 16 Dec 2026 |
| Run unattended or scripted (`codex exec`) | Allowed | "Use `codex exec` to run Codex in scripts and CI". | [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) | 16 Dec 2026 |
| Run in CI | Allowed with an API key. ChatGPT sign-in only on trusted private runners | "API keys are the right default for automation". For ChatGPT sign-in in CI: "Do not use this workflow for public or open-source repositories." | [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated | The auth page says "treat `~/.codex/auth.json` like a password: it contains access tokens." Concordia reads `auth.json` in the account's `CODEX_HOME`, checks that the access or ID token is not empty, and decodes the ID token for the email and plan. Without an email it shows the first 8 characters of `account_id`. It does not store or forward the tokens. | [Codex auth](https://learn.chatgpt.com/docs/auth) | 16 Dec 2026 |
| Redistribute or host Concordia | Local or open-source app: may continue. Commercial or hosted service with App Server auth: Not allowed | "If you’ve built a local or open-source application using Codex app-server authentication, you can continue using it". "App-server authentication has never been permitted for commercial or hosted services." The Codex CLI is under the "Apache License, Version 2.0". Concordia is MIT, ships no Codex binary and runs App Server locally under the user's own `codex login`. | [App Server](https://learn.chatgpt.com/docs/app-server#auth-endpoints), [CLI licence](https://github.com/openai/codex/blob/main/LICENSE) | 16 Dec 2026 |

### Cursor

Cursor's pages now carry the banner "Cursor is now Grok Build". The rows below quote Cursor's own terms and AUP, which apply to the legacy `cursor-agent` CLI. Plans billed through SpaceXSI follow the [Grok Build table](#grok-build-spacexsi). The SpaceXSI X-Subscription terms add: "Your use of Cursor Third-Party Components is also subject to the Cursor Acceptable Use Policy".

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Nothing on one person holding several accounts. The default Cursor home uses native login. Each extra legacy Cursor account uses its own key file. | [Cursor Terms, updated 3 Sep 2026](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Use another person's account | Not stated as a ban | §3: "You are solely responsible for maintaining the confidentiality of your account and password". The AUP: "If you allow others to use the Service under your account, you are responsible for ensuring they know and follow this AUP". | [Cursor Terms §3](https://cursor.com/terms-of-service), [Cursor AUP, updated 11 Aug 2026](https://cursor.com/en-US/acceptable-use-policy) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia switches with `/use`. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not stated | Nothing on own accounts. By default Concordia pauses and asks. | [Cursor AUP](https://cursor.com/en-US/acceptable-use-policy) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not stated | Nothing on own accounts. The AUP bars "circumventing any rate limits or restrictions" and "Manipulating, circumventing, or interfering with Anysphere's subscription, billing, or usage-metering systems, including through direct or automated means". Concordia does this only with the same opt-in and cap as above. | [Cursor AUP](https://cursor.com/en-US/acceptable-use-policy) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. Concordia sends a bounded handoff. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Run unattended or scripted | The CLI page invites it. The AUP bars automated access | CLI page: "Use Cursor CLI in scripts and automation workflows." AUP: "Accessing the Service through automated or non-human means, whether through a bot, script, or otherwise". The AUP bullet states no exception. | [Cursor CLI](https://cursor.com/cli), [Cursor AUP](https://cursor.com/en-US/acceptable-use-policy) | 16 Dec 2026 |
| Run in CI | The CLI page invites it. The AUP bars automated access | CLI page: "Integrate Cursor CLI with GitHub Actions for automated CI/CD workflows." The same AUP bullet applies. | [Cursor CLI](https://cursor.com/cli), [Cursor AUP](https://cursor.com/en-US/acceptable-use-policy) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated | Nothing on it. Concordia reads `cli-config.json` in the Cursor home for the email and model. For extra legacy accounts it reads the key file you saved and passes it to the child as `CURSOR_API_KEY`, removing `CURSOR_AUTH_TOKEN`. | [Cursor Terms](https://cursor.com/terms-of-service) | 16 Dec 2026 |
| Redistribute or host Concordia | Concordia: Not stated. Renting or selling the service: Not allowed | Under §1.5 you may not "(iii) rent, lease, lend, or sell the Service". Concordia ships no Cursor binary. | [Cursor Terms §1.5](https://cursor.com/terms-of-service) | 16 Dec 2026 |

### Grok Build (SpaceXSI)

These rows cover the native `grok` CLI and plans under the SpaceXSI consumer and X-Subscription terms, both last updated 27 Oct 2026. Concordia does not switch automatically between a `grok` home and a `cursor-agent` home.

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not stated | Nothing on one person holding several accounts. Concordia keeps each Grok account in its own home. | [SpaceXSI Terms](https://spacexsi.com/legal/terms-of-service), [X-Subscription Terms](https://spacexsi.com/legal/x-subscription-terms-of-service) | 16 Dec 2026 |
| Use another person's account | Not allowed | "You may not share your account credentials or make your account available to anyone else, and are responsible for all activities that occur under your account". | [SpaceXSI Terms §2](https://spacexsi.com/legal/terms-of-service), [X-Subscription Terms §2](https://spacexsi.com/legal/x-subscription-terms-of-service) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia switches with `/use`. | [SpaceXSI Terms](https://spacexsi.com/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not stated | Nothing on own accounts. The terms say "we may implement rate limitations to accommodate system resources or usage needs". By default Concordia pauses and asks. | [SpaceXSI Terms §4](https://spacexsi.com/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not stated | Nothing on own accounts. The AUP bars "circumventing any rate limits or restrictions". Concordia does this only with the same opt-in and cap as above. | [SpaceXSI AUP, effective 14 Aug 2026](https://spacexsi.com/legal/acceptable-use-policy) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. Concordia sends a bounded handoff. | [SpaceXSI Terms](https://spacexsi.com/legal/terms-of-service) | 16 Dec 2026 |
| Run unattended or scripted | Allowed | "Use headless mode for scripts, bots, or other machine-friendly tasks." The AUP bars access "through unauthorized automated or non-human means". | [Grok headless](https://docs.grok.com/build/cli/headless-scripting), [SpaceXSI AUP](https://spacexsi.com/legal/acceptable-use-policy) | 16 Dec 2026 |
| Run in CI | Allowed | The docs say to pass `--no-auto-update` "in scripts, CI, or other automated environments". | [Grok headless](https://docs.grok.com/build/cli/headless-scripting) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated | Nothing on it. Concordia checks that `config.toml` and `auth.json` exist in the Grok home and reads `config.toml` for the model. It does not open `auth.json`. It removes `XAI_API_KEY` from the child. | [SpaceXSI Terms](https://spacexsi.com/legal/terms-of-service) | 16 Dec 2026 |
| Redistribute or host Concordia | Concordia: Not stated. Leasing or reselling the service: Not allowed | Under X-Subscription Terms §3 you may not "(iii) rent, lease, lend, or sell the Service". The AUP bars "Modifying, copying, translating, leasing, selling, reselling, distributing" the Service. Concordia ships no Grok binary. | [X-Subscription Terms §3](https://spacexsi.com/legal/x-subscription-terms-of-service), [SpaceXSI AUP](https://spacexsi.com/legal/acceptable-use-policy) | 16 Dec 2026 |

### OpenCode backends

OpenCode passes your prompt to whatever backend you configured. For an Anthropic or OpenAI backend, the tables above apply. The rows below cover OpenCode itself and its own hosted plans (Console, Go).

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Not allowed to get around limits on OpenCode's hosted plans | Bars anyone who "creates, maintains, or uses multiple accounts to circumvent usage limits". | [OpenCode Terms of Use, effective 25 Nov 2026](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Use another person's account | Not allowed | Bars anyone who "resells, sublicenses, or otherwise makes the Services, or any account, API key, credentials, or Credits," "available to any third party, except as expressly approved by OpenCode in writing". | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Switch accounts manually | Not stated | Nothing on switching. Concordia's `/connect` sets up only the single built-in OpenCode account. | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Not allowed on OpenCode's hosted plans | Same clause: "uses multiple accounts to circumvent usage limits". | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not allowed on OpenCode's hosted plans | Same clause. Concordia does not yet stop this for OpenCode: the **Continue on another account of the same provider** switch can be turned on while OpenCode is selected. See [release blocker 1](https://github.com/dariodaddamio/concordia/blob/main/docs/provider-terms.md#release-blockers). | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. Concordia sends a bounded handoff. | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Run unattended or scripted | Allowed | "`opencode acp` runs OpenCode as an Agent Client Protocol agent". | [OpenCode ACP](https://opencode.ai/docs/cli/acp/) | 16 Dec 2026 |
| Run in CI | Allowed with a provider API key or a Console service account | "In CI, pass a provider API key as a secret and use standalone mode so the private server receives it." Console service account keys are listed as best for "CI, shared machines, and integrations". | [OpenCode commands](https://opencode.ai/docs/cli/commands), [Console API keys](https://opencode.ai/docs/console/api/) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not stated | Nothing on it. Concordia checks whether `auth.json` or an `opencode.json` config exists and never opens `auth.json`. | [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |
| Redistribute or host Concordia | Allowed for the client. Not allowed for hosted access | Client: "Permission is hereby granted, free of charge". Hosted: bars anyone who "resells, sublicenses, or otherwise makes the Services ... available to any third party". | [MIT licence](https://github.com/anomalyco/opencode/blob/dev/LICENSE), [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) | 16 Dec 2026 |

### Antigravity (Google)

The rows on owning several accounts, switching by hand, and continuing after a limit draw solely on Google developer forum answers. Both answers come from forum members titled "Regular" (19 Oct 2026 and 9 Dec 2026). Neither is Google staff, an admin or a moderator. The answers do not fully agree. The 19 Oct answer allows switching by hand. The 9 Dec answer says "you may not pool or cycle multiple accounts to bypass or expand Antigravity usage limits", although the question it answers was about another person's subscription.

| Question | Status | What the source says | Source | Checked |
| --- | --- | --- | --- | --- |
| Own several paid accounts | Allowed (forum answer) | One person may "maintain two separate, fully paid Google AI Pro subscriptions on two different @gmail.com accounts". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436) | 16 Dec 2026 |
| Use another person's account | Not allowed | The terms bar "sharing, pooling, or reselling individual entitlements across multiple users". A forum answer adds: "each account should only be used by its authorized account holder rather than switching onto another person's subscription". | [Antigravity terms §6](https://antigravity.google/terms/), [forum answer, 9 Dec 2026](https://discuss.ai.google.dev/t/policy-clarification-manually-switching-between-two-independently-subscribed-accounts/209838) | 16 Dec 2026 |
| Switch accounts manually | Allowed (forum answer) | "manually switch between them on the same computer", "switched manually through the official sign-in flow". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436) | 16 Dec 2026 |
| Continue on another own account after a limit, manually | Forum answers disagree | 19 Oct: "When you hit your quota on the first account, sign out ... and select your second Google account". 9 Dec: "you may not pool or cycle multiple accounts to bypass or expand Antigravity usage limits", and doing so "even manually on the same device without automation" "can be flagged as quota circumvention". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436), [forum answer, 9 Dec 2026](https://discuss.ai.google.dev/t/policy-clarification-manually-switching-between-two-independently-subscribed-accounts/209838) | 16 Dec 2026 |
| Continue on another own account after a limit, automatically | Not allowed (forum answer) | The 19 Oct permission applies "without automated account-rotation scripts or third-party tools". | [Forum answer, 19 Oct 2026](https://discuss.ai.google.dev/t/google-antigravity-using-two-separate-paid-google-ai-pro-accounts/190436) | 16 Dec 2026 |
| Continue on another provider with a handoff file | Not stated | Nothing on handoffs. | [Antigravity terms](https://antigravity.google/terms/) | 16 Dec 2026 |
| Run unattended or scripted | Allowed | "using the Antigravity CLI in headless mode ... is permitted". | [Antigravity terms §6](https://antigravity.google/terms/) | 16 Dec 2026 |
| Run in CI | Allowed after an interactive sign-in | "Run Antigravity CLI non-interactively to script agent tasks, integrate with CI pipelines, and capture machine-readable output." "Headless mode uses your cached credentials. Authenticate once with an interactive `agy` session first." | [Antigravity headless CLI](https://antigravity.google/docs/cli/headless/) | 16 Dec 2026 |
| Concordia reading the CLI's credential files | Not allowed to use them elsewhere | Bars "using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software". Concordia checks sign-in with `agy login --status`. | [Antigravity terms §6](https://antigravity.google/terms/) | 16 Dec 2026 |
| Redistribute or host Concordia | Third-party UI wrapping: Allowed. Raw proxy, pooling or resale: Not allowed | Google permits "wrapping it with a third-party user interface (e.g., via agent client protocol)" and bars "repurposing the Antigravity harness to act as a raw model proxy" and "sharing, pooling, or reselling individual entitlements across multiple users". Concordia uses the installed headless CLI (`agy -p`, or `--print=<prompt>` when the prompt starts with `-`, with `--output-format stream-json`) and ships no Antigravity binary. | [Antigravity terms §6](https://antigravity.google/terms/) | 16 Dec 2026 |

## What a handoff sends

When a chat stops at a usage limit, Concordia can pause for your choice or continue on another account or provider. A fresh destination can receive:

- the interrupted request and supported attachments;
- a map of recent work, capped at 6,000 characters;
- changed or referenced file paths and pointers to the native history;
- pending questions and answers.

The native history files stay on your machine. A later tool call can bring short excerpts from them into a turn. Concordia does not copy the full native session to the destination. Automatic sending does not wait for a review. File tools skip known credential files, and local logs are redacted. These controls do not prove that prompts, attachments or files are free of secrets.

Send work to another provider only if your organization and customers allow that provider to receive the code, prompts and prior output under its data terms. For sensitive work, start a fresh session with a minimal prompt.

## What Concordia does today

- **Limit behaviour.** In `/config`, **When a limit is reached** defaults to **Pause and ask**: Concordia stops and asks. Automatic mode can try another model on the same account or another signed-in account. Moving to another account of the same provider needs a separate switch, **Continue on another account of the same provider**, which is off by default. Turning it on records that you accept the provider's terms for several accounts and also sets **When a limit is reached** to automatic. The switch does not yet stop you turning it on for OpenCode. Automatic attempts are bounded to four account and model pairs, with at most 3 automatic handoffs a day per destination by default. An uncertain tool or process result stops automatic replay. **This session's handoff** changes the behaviour for the current session only.
- **Accounts.** Each account has its own CLI home. You switch with `/use`. Sign-in always goes
  through the provider's own flow. For Antigravity, Concordia checks sign-in with
  `agy login --status`.
- **Credential files.** To show an account and plan label, Concordia reads Claude's `.credentials.json` (checking that the access token is not empty) and `.claude.json`, and Codex's `auth.json` (checking the tokens and decoding the ID token). It does not store or forward the tokens. For Cursor it reads `cli-config.json` for the email and model; for extra legacy Cursor accounts it reads the key file you saved and passes it to that CLI. For Grok it checks that `config.toml` and `auth.json` exist and reads only `config.toml`. For OpenCode it checks that `auth.json` or a config file exists and never opens `auth.json`.
- **Distribution.** Concordia is MIT. The release contains Concordia and its notices, and no provider binaries.

## Planned

- Account and plan labels will come from each CLI's status output instead of token files.
- Concordia will require the owner to switch Antigravity accounts through the official sign-in flow and will block automatic account rotation. The current adapter has no Antigravity-specific rotation guard.

The full list of open items is under [release blockers](https://github.com/dariodaddamio/concordia/blob/main/docs/provider-terms.md#release-blockers).
