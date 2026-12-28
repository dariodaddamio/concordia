import type { AgentFeedbackMode } from "@concordia/contracts";
import type { V2TurnStartParams__AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@concordia/provider-core/server/runtimeInstructions";

import {
  CONCORDIA_BROWSER_TOOL_INSTRUCTIONS,
  CONCORDIA_DEVICE_TOOL_INSTRUCTIONS,
  concordiaOrchestrationSections,
} from "@concordia/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface ConcordiaToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  readonly homeWidgets?: boolean;
  readonly askInQuestionBox?: boolean;
}

const normalizeAvailability = (
  availability: boolean | ConcordiaToolAvailability,
): ConcordiaToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: ConcordiaToolAvailability): string =>
  [
    tools.browser ? CONCORDIA_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? CONCORDIA_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | ConcordiaToolAvailability = true,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const tools = toolInstructions(availability);
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      concordiaOrchestrationSections(availability.nativeSubagents, {
        themeRouting: true,
        widgetRouting: availability.homeWidgets === true,
        askInQuestionBox: availability.askInQuestionBox === true,
      }).map((section, index) => [
        `concordia_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    concordia_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({ harness: "Codex", ...runtime }),
    },
    ...(tools ? { concordia_tools: { kind: "application", value: tools } } : {}),
  };
}
