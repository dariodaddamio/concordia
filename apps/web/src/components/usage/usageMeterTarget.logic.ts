import type { ModelSelection, ProviderInstanceId, ServerProvider } from "@concordia/contracts";

import { deriveEffectiveComposerModelState } from "../../composerDraftStore";

type ComposerModelInput = Parameters<typeof deriveEffectiveComposerModelState>[0];

/**
 * The login and model the usage meter is about: a started chat's own session, which the composer
 * may have had to leave for another login, and before that whatever the composer would send.
 */
export function resolveUsageMeterTarget(input: {
  readonly threadStarted: boolean;
  readonly sessionInstanceId: ProviderInstanceId | null;
  readonly threadModelSelection: ModelSelection | null;
  readonly projectModelSelection: ModelSelection | null;
  readonly draft: ComposerModelInput["draft"];
  readonly composer: {
    readonly selectedInstanceId: ProviderInstanceId | undefined;
    readonly requestedInstanceId: ProviderInstanceId | null | undefined;
    readonly unavailableInstanceId: ProviderInstanceId | null | undefined;
    readonly driver: ServerProvider["driver"];
  };
  readonly providers: readonly ServerProvider[];
  readonly settings: ComposerModelInput["settings"];
}): { readonly instanceId: ProviderInstanceId | null; readonly model: string | null } {
  const { threadStarted, threadModelSelection, projectModelSelection, draft, composer } = input;
  if (threadStarted) {
    const instanceId = input.sessionInstanceId ?? threadModelSelection?.instanceId ?? null;
    const picked =
      draft?.modelSelectionExplicit && draft.activeProvider === instanceId && instanceId !== null
        ? draft.modelSelectionByProvider[instanceId]
        : undefined;
    const own = threadModelSelection?.instanceId === instanceId ? threadModelSelection : null;
    return { instanceId, model: picked?.model ?? own?.model ?? null };
  }
  const instanceId = composer.selectedInstanceId;
  if (instanceId === undefined) {
    return { instanceId: composer.unavailableInstanceId ?? null, model: null };
  }
  const { selectedModel } = deriveEffectiveComposerModelState({
    draft,
    threadStarted,
    providers: input.providers,
    selectedProvider: composer.driver,
    selectedInstanceId: instanceId,
    requestedInstanceId: composer.requestedInstanceId,
    threadModelSelection,
    projectModelSelection,
    settings: input.settings,
  });
  return { instanceId, model: selectedModel || null };
}
