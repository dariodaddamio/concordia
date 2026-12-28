# Allow a blocked command once

If your own hook blocks a command that an agent needs, the agent can ask you to let it run once.

The question in the chat and in [Needs attention](./needs-attention.md) shows the command, its folder and the agent's reason.

- **Accept** lets exactly this command run once, in this folder and chat, before the agent's turn ends.
- **Decline** tells the agent to go on without it.

| Agent  | Works                                                |
| ------ | ---------------------------------------------------- |
| Claude | Yes, for its Bash tool. Not for its PowerShell tool. |
| Codex  | Yes, from version 0.166                              |
| Others | No. The hook keeps blocking.                         |

## Prepare your hook

Before the hook blocks a command, it has to send its input unchanged to the address in `CONCORDIA_HOOK_URL`. If the answer is status `200` with the text `accepted`, let the command through. In every other case, block it and pass the answer on, because it tells the agent how to ask you.

This `PreToolUse` hook for Claude and Codex blocks `rm -r`:

```sh
#!/bin/sh
input=$(cat)
case "$input" in *"rm -r"*) ;; *) exit 0 ;; esac
answer=$(printf '%s' "$input" | curl -q -sS --max-time 10 --data-binary @- "$CONCORDIA_HOOK_URL" 2>&1)
[ "$answer" = accepted ] && exit 0
echo "Deleting folders is blocked. $answer" >&2
exit 2
```

Put rules that block the same command into one hook, because asking uses the acceptance up.

## What it does not protect against

An agent in Full access runs as you. It could change the hook, write the command in another way, change a script after you accepted it, or sign in to Concordia as you. If a rule must hold against that, run the agent as another user of the computer or in a container.
