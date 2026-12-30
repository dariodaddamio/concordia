import {
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ModelSelection,
  type ProjectId,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
  type ServerSettings,
} from "@concordia/contracts";

import { createModelSelection } from "./model.ts";
import { exhaustedUsageWindow } from "./usageLimits.ts";

/** Agents whose accounts reach many companies; the part before the model's slash names the company. */
const MULTI_COMPANY_DRIVERS: ReadonlySet<string> = new Set(["opencode", "pi"]);
const EFFORT_OPTIONS: ReadonlySet<string> = new Set([
  "reasoningEffort",
  "effort",
  "thinking",
  "variant",
]);

type TextJob = "short" | "brief";

/** The account's cheap default, if it stays with the company the chat's model already talks to. */
function cheapModel(provider: ServerProvider, chatModel: string): string | undefined {
  const cheap = DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[provider.driver];
  // Behind a custom model or endpoint, the vendor's default may not exist or may be another company's.
  if (
    cheap === undefined ||
    provider.auth.endpoint !== undefined ||
    provider.models.some((model) => model.slug === chatModel && model.isCustom)
  ) {
    return undefined;
  }
  if (!MULTI_COMPANY_DRIVERS.has(provider.driver)) return cheap;
  return cheap.split("/")[0] === chatModel.split("/")[0] &&
    provider.models.some((model) => model.slug === cheap)
    ? cheap
    : undefined;
}

function lowEffort(provider: ServerProvider, slug: string): ModelSelection["options"] {
  const descriptors = provider.models.find((model) => model.slug === slug)?.capabilities
    ?.optionDescriptors;
  return descriptors?.flatMap((descriptor) => {
    if (descriptor.type !== "select" || !EFFORT_OPTIONS.has(descriptor.id)) return [];
    const value = ["low", "minimal"].find((id) =>
      descriptor.options.some((option) => option.id === id),
    );
    return value === undefined ? [] : [{ id: descriptor.id, value }];
  });
}

/**
 * The model on `selection`'s account for a short text: the one its owner named for small tasks, the
 * cheap default of the same company, or `selection`'s own. Null when the account cannot write it.
 */
export function resolveModelOnAccount(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
  job: TextJob = "short",
): ModelSelection | null {
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  if (
    !provider?.enabled ||
    !isProviderAvailable(provider) ||
    !isProviderTextGenerationCapable(provider)
  ) {
    return null;
  }
  const model = [
    provider.smallModel,
    cheapModel(provider, selection.model),
    job === "short" ? selection.model : undefined,
  ].find(
    (slug) =>
      slug !== undefined &&
      provider.models.find((candidate) => candidate.slug === slug)?.supportsTextGeneration !==
        false &&
      !exhaustedUsageWindow(provider, now, slug),
  );
  return model === undefined
    ? null
    : createModelSelection(provider.instanceId, model, lowEffort(provider, model));
}

/**
 * Who writes a text while nobody chose a text generation model: the chat's own account, or without a
 * chat the account of the default model. Null means no account was picked for it, and nothing is sent.
 */
export function resolveAccountTextModel(input: {
  /** Resolved for the project. */
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly chat: ModelSelection | null;
  readonly now: number;
  readonly job?: TextJob | undefined;
}): ModelSelection | null {
  const isEnabled = (instanceId: ServerProvider["instanceId"]) =>
    resolveProjectProviderInstanceEnabled(input.settings, input.projectId, instanceId);
  const picked = input.chat ?? input.settings.defaultModelSelection;
  if (picked !== null) {
    return isEnabled(picked.instanceId)
      ? resolveModelOnAccount(picked, input.providers, input.now, input.job)
      : null;
  }
  // With one account ready there is nothing to choose between, unless it reaches many companies.
  const ready = input.providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      provider.status !== "error" &&
      provider.auth.status !== "unauthenticated" &&
      isProviderAvailable(provider) &&
      isEnabled(provider.instanceId),
  );
  const [only] = ready;
  if (only === undefined || ready.length > 1) return null;
  const model = MULTI_COMPANY_DRIVERS.has(only.driver)
    ? only.smallModel
    : (only.models.find((candidate) => candidate.isDefault)?.slug ??
      DEFAULT_MODEL_BY_PROVIDER[only.driver]);
  return model === undefined
    ? null
    : resolveModelOnAccount(
        { instanceId: only.instanceId, model },
        input.providers,
        input.now,
        input.job,
      );
}
