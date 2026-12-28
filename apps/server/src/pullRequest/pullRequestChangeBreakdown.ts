import type { PullRequestChangeBreakdown } from "@concordia/contracts";
import { summarizeChangedFiles } from "@concordia/shared/changedFileKind";
import type { ProviderFileStats } from "@concordia/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
