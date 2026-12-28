import { useAtomValue } from "@effect/atom-react";
import type { AttentionItem } from "@concordia/client-runtime/state/attention";
import type { TimestampFormat } from "@concordia/contracts/settings";
import { useMessages } from "gt-react";

import { useLimitWaitAccount } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { attentionLine } from "./attentionPresentation";

export function useAttentionLine(
  item: AttentionItem,
  timestampFormat: TimestampFormat,
  nowMs: number,
): string {
  const m = useMessages();
  const account = useLimitWaitAccount(item.environmentId, item.kind === "limit" ? item : null);
  const otherProviderOnly = useAtomValue(
    serverEnvironment.configValueAtom(item.environmentId),
    (config) => config?.settings.accountSwitchOtherProviderOnly === true,
  );
  return attentionLine(item, timestampFormat, nowMs, m, account, otherProviderOnly);
}
