# Grok Build

`/use add grok-build` opens the Grok Build login flow. Accounts previously saved as Cursor or
Grok appear together in `/use` and `/usage`. Concordia reads both old provider names and writes
`grok-build` the next time it saves settings. Account IDs, nicknames, homes and exact session
IDs stay attached to their original accounts. `cursor` and `grok` still work as provider
arguments.

| | cursor-agent | grok |
| --- | --- | --- |
| Discovery | Preferred. Override with `CONCORDIA_AGENT_BIN`. | Fallback. Override with `CONCORDIA_GROK_BIN`. |
| Account | Default `.cursor` home or an extra account with its own existing API-key file | Selected `GROK_HOME`, including existing `.grok` accounts |
| Transport | Print stream JSON, or `cursor-agent acp` with `/native ACCOUNT on`. Images use ACP. | `grok agent stdio` over ACP |
| Models | Native model listing for the selected account | Existing model selections can still be sent. Concordia has no supported account catalog for this executable. |
| Usage | Native `/usage` data for the selected account where available | Usage is unavailable for this executable. |
| Resume | The saved native session ID is passed to `--resume` or ACP `session/load`. | ACP `session/load` uses the saved native session ID. |

Automatic discovery skips the unqualified `agent` executable name. Each saved account uses the
CLI that understands its home. A Grok CLI home still needs `grok` when both executables are
installed. Missing executables leave the account and its saved data available. Concordia reports
that Plan mode requires `cursor-agent` because the `grok` integration has no verified read-only
mode.

The ACP client uses permission and question requests from the active session. With `grok` it
uses the advertised cached-token authentication method, when present. Both transports keep
login with the native CLI. Concordia does not copy credentials between homes.

See [provider processes and permissions](how-concordia-connects-providers.md) for launch details.
