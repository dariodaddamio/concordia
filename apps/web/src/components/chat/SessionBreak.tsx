import { useAtomValue } from "@effect/atom-react";
import {
  isSessionBreak,
  resolveHandoffEndpoints,
  type HandoffTimelineRun,
} from "@concordia/client-runtime/handoff";
import type {
  EnvironmentId,
  OrchestrationV2TurnItem,
  ProviderInstanceId,
  ServerProvider,
} from "@concordia/contracts";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { NO_PROVIDERS_ATOM, providersIgnoringCheckedAtAtom } from "../../state/server";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { formatQuietTime } from "./quietTime";

type HandoffItem = Extract<OrchestrationV2TurnItem, { type: "handoff" }>;

/** What the timeline and its overview say about one break. */
export type SessionBreakSource =
  /** `/clear` or an automation started without the earlier conversation. */
  { readonly kind: "cleared" } | { readonly kind: "handoff"; readonly item: HandoffItem };

export function handoffBreakSource(item: OrchestrationV2TurnItem): SessionBreakSource | null {
  return item.type === "handoff" && isSessionBreak(item) ? { kind: "handoff", item } : null;
}

function accountName(providers: ReadonlyArray<ServerProvider>, instanceId: ProviderInstanceId) {
  return (
    providers.find((provider) => provider.instanceId === instanceId)?.displayName ?? instanceId
  );
}

/** Why the session above ended, and what goes on below. Says only what the chat recorded. */
export function useSessionBreakText(
  environmentId: EnvironmentId | null,
  source: SessionBreakSource | null,
  runs: ReadonlyArray<HandoffTimelineRun>,
): { readonly ended: string; readonly goesOn: string } | null {
  const gt = useGT();
  const locale = useFormattingLocale();
  const providers = useAtomValue(
    environmentId === null || source === null
      ? NO_PROVIDERS_ATOM
      : providersIgnoringCheckedAtAtom(environmentId),
  );
  if (source === null) return null;
  if (source.kind === "cleared") {
    return {
      ended: gt`New session`,
      goesOn: gt`The agent doesn't see the messages above.`,
    };
  }
  const { item } = source;
  const { from, to } = resolveHandoffEndpoints(item, runs);
  const provider = providers.find((candidate) => candidate.instanceId === to.instanceId);
  const knownModel = provider?.models.find((candidate) => candidate.slug === to.model);
  const model = knownModel
    ? getTriggerDisplayModelName(knownModel, provider?.driver)
    : (to.model ?? null);
  const account = accountName(providers, to.instanceId);
  const moved = from.length > 0 && from.every((endpoint) => endpoint.instanceId !== to.instanceId);
  const percent = item.map?.usedPercent;
  const fromNames = [
    ...new Set(from.map((endpoint) => accountName(providers, endpoint.instanceId))),
  ].join(", ");
  const quietMinutes = item.map?.quietMinutes;
  const ended = item.map?.contextFull
    ? percent === undefined
      ? gt`Session ended, context nearly full`
      : gt`Session ended, context ${{ percent }}% full`
    : moved
      ? percent === undefined
        ? gt`Moved from ${{ account: fromNames }}`
        : gt`Moved from ${{ account: fromNames }}, context ${{ percent }}% full`
      : quietMinutes !== undefined
        ? gt`Session ended, quiet for ${{ duration: formatQuietTime(quietMinutes, locale) }}`
        : item.map?.sessionLost
          ? gt`The earlier session could not be continued`
          : gt`New session`;
  // Only a map proves that the session is a fresh one: an account can also get back its own.
  const target = [moved || model === null ? account : null, model].filter(Boolean).join(", ");
  return {
    ended,
    goesOn: item.map
      ? gt`Goes on in a fresh session with ${{ target }}`
      : gt`Goes on with ${{ target }}`,
  };
}

/** The line between two sessions of one chat. */
export function SessionBreak({
  ended,
  children,
}: {
  readonly ended: string;
  readonly children?: ReactNode;
}) {
  const line = <span aria-hidden className="h-px min-w-4 flex-1 bg-foreground/20" />;
  return (
    <div data-session-break className="flex flex-col gap-0.5 pt-1 pb-4 text-center text-sm">
      <div className="flex items-center gap-3">
        {line}
        <span className="max-w-4/5 font-medium text-balance text-foreground wrap-anywhere">
          {ended}
        </span>
        {line}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 text-secondary-label">
        {children}
      </div>
    </div>
  );
}
