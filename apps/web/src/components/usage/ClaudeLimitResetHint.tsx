import { T } from "gt-react";

import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";

const CLAUDE_USAGE_URL = "https://claude.ai/settings/usage";

/** Only Claude can show and use its resets: reading them would take the account's sign-in key. */
export function ClaudeLimitResetHint() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>
        <T>
          Got a limit reset? Use it on claude.ai with this account: Settings → Usage → Reset for
          free. Or type /limit-reset in Claude Code.
        </T>
      </span>
      <Button
        size="xs"
        variant="outline"
        onClick={() => void ensureLocalApi().shell.openExternal(CLAUDE_USAGE_URL)}
      >
        <T>Open on claude.ai</T>
      </Button>
    </div>
  );
}
