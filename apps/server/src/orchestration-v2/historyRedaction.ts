import type { HandoffMapRedaction } from "@concordia/provider-core/server/handoffMap";
import { printsSecrets, redactCommandText, redactKeys } from "@concordia/shared/redactText";

import { withoutWebhookUrlToken } from "../scheduledTasks/webhookUrlToken.ts";

/** The patterns for keys look back over many lines, so they get a text in short parts. */
const REDACT_AT_ONCE = 4_000;
const PRIVATE_KEY = /-----BEGIN [^-\n]+-----[\s\S]*?(?:-----END [^-\n]+-----|$)/gu;

/** `text` without webhook tokens and keys, in parts that end where a line ends. */
export function* safeParts(text: string): Generator<string> {
  const rest = withoutWebhookUrlToken(text).replace(PRIVATE_KEY, "[REDACTED]");
  for (let from = 0; from < rest.length;) {
    let end = from + REDACT_AT_ONCE;
    if (end < rest.length) {
      const part = rest.slice(from, end);
      const cut = Math.max(part.lastIndexOf("\n"), part.search(/\s\S*$/u));
      if (cut > 0) end = from + cut + 1;
    }
    yield redactKeys(rest.slice(from, end));
    from = end;
  }
}

const command = (text: string) => redactCommandText(withoutWebhookUrlToken(text));

/** What a handoff map and a search inside a chat may show of its saved text. */
export const historyRedaction = {
  text: (text) => [...safeParts(text)].join(""),
  command,
  output: (printedBy, output) => (printsSecrets(printedBy) ? "[output withheld]" : command(output)),
} satisfies HandoffMapRedaction;
