import type { EnvironmentId } from "@concordia/contracts";
import { formatPercent, formatTokens, formatUsd, makeWindow } from "@concordia/shared/usageFormat";
import { isModelCostUnknown } from "@concordia/shared/usageMerge";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useUsage } from "../../state/usage";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import type { UsageAccessPrompt } from "./UsageAccessDialog";
import { PROVIDER_PRESENTATION } from "./usageProviders";

const DETAILS_DAYS = 30;

/** Cost, tokens and cache per agent. Local history does not say which account paid for a chat. */
export function UsageDetails({
  environmentId,
  onAskAccess,
}: {
  readonly environmentId: EnvironmentId;
  readonly onAskAccess: (prompts: readonly UsageAccessPrompt[]) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [window] = useState(() => makeWindow(DETAILS_DAYS));
  const [selected] = useState<ReadonlySet<EnvironmentId>>(() => new Set([environmentId]));
  const { merged, selectedEnvironments, isPending } = useUsage(window, selected);
  const environment = selectedEnvironments[0];
  const prompts: readonly UsageAccessPrompt[] = (environment?.accessRequests ?? []).map(
    (request) => ({
      environmentId,
      environmentLabel: "",
      instanceId: request.instanceId,
      driver: request.driver,
    }),
  );
  const rows = merged.providers
    .filter((provider) => provider.totalTokens > 0)
    .map((provider) => {
      const models = merged.models.filter((model) => model.provider === provider.provider);
      const cached = models.reduce((sum, model) => sum + model.tokens.cachedInputTokens, 0);
      const input = models.reduce(
        (sum, { tokens }) =>
          sum + tokens.uncachedInputTokens + tokens.cachedInputTokens + tokens.cacheCreationTokens,
        0,
      );
      return {
        ...provider,
        cacheShare: input > 0 ? cached / input : 0,
        costUnknown: models.every(isModelCostUnknown),
      };
    });

  return (
    <div className="flex flex-col gap-3 text-xs">
      {environment?.error ? (
        <p className="text-muted-foreground">{environment.error}</p>
      ) : isPending ? (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Spinner size="xs" aria-hidden />
          <T>Checking</T>
        </p>
      ) : rows.length > 0 ? (
        <>
          <table className="w-full text-end tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="pb-2 text-start font-normal">{gt`Agent`}</th>
                <th scope="col" className="pb-2 text-end font-normal">{gt`Cost`}</th>
                <th scope="col" className="pb-2 text-end font-normal">{gt`Tokens`}</th>
                <th scope="col" className="pb-2 text-end font-normal">{gt`From cache`}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.provider} className="border-t border-border/60">
                  <th scope="row" className="py-2 text-start text-sm font-medium">
                    {PROVIDER_PRESENTATION[row.provider].label}
                  </th>
                  <td className="py-2 text-sm font-semibold">
                    {row.costUnknown ? gt`Unpriced` : formatUsd(row.costUsd, locale)}
                  </td>
                  <td className="py-2">{formatTokens(row.totalTokens, locale)}</td>
                  <td className="py-2">{formatPercent(row.cacheShare, undefined, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-muted-foreground">
            <T>
              Last 30 days, all accounts of an agent together. Cost is an estimate at API prices.
            </T>
          </p>
        </>
      ) : prompts.length === 0 ? (
        <p className="text-muted-foreground">
          <T>No usage in the last 30 days</T>
        </p>
      ) : null}
      {prompts.length > 0 ? (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          onClick={() => onAskAccess(prompts)}
        >
          {gt`Allow usage access`}
        </Button>
      ) : null}
    </div>
  );
}
