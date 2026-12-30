import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ModelSelection, ProjectId, ProviderInstanceId } from "@concordia/contracts";
import * as DateTime from "effect/DateTime";
import { paidByPlan } from "@concordia/shared/accountSwitch";
import { exhaustedUsageWindow } from "@concordia/shared/usageLimits";
import { resolveAccountTextModel, resolveModelOnAccount } from "@concordia/shared/accountTextModel";
import { resolveProjectSettings } from "@concordia/shared/projectSettings";
import * as Schema from "effect/Schema";
import * as ServerSettings from "../serverSettings.ts";
import type { ProviderTextGeneration } from "@concordia/provider-core/server/textGeneration";
import { TextGenerationError } from "@concordia/contracts";

import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@concordia/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@concordia/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  HandoffBriefGenerationInput,
  HandoffBriefGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@concordia/provider-core/server/textGeneration";

type RoutedInput<Input> = Omit<Input, "modelSelection"> & {
  /** The model the person chose for this text; null leaves it to the chat's own account. */
  readonly modelSelection: ModelSelection | null;
  /** The chat the text is about. */
  readonly chatModelSelection?: ModelSelection | null | undefined;
};

type RoutedTextGeneration = {
  readonly [Operation in keyof ProviderTextGeneration]: (
    input: RoutedInput<Parameters<ProviderTextGeneration[Operation]>[0]>,
  ) => ReturnType<ProviderTextGeneration[Operation]>;
};

export class TextGeneration extends Context.Service<TextGeneration, RoutedTextGeneration>()(
  "concordia/textGeneration/TextGeneration",
) {}

/** Nothing was sent, because no account the person picked can write the text. */
export class NoTextModelError extends Schema.TaggedError<NoTextModelError>()(
  "NoTextModelError",
  {},
) {}
const isNoTextModelError = Schema.is(NoTextModelError);
export const wasNotSent = (error: TextGenerationError) => isNoTextModelError(error.cause);

const notSent = (operation: TextGenerationOp, detail: string) =>
  new TextGenerationError({ operation, detail, cause: new NoTextModelError() });

export const noTextModel = (operation: TextGenerationOp) =>
  notSent(
    operation,
    operation === "generateReviewGuide"
      ? REVIEW_GUIDE_NEEDS_AGENT
      : "The chat's own account cannot write this text now, and Concordia does not send it to another provider. Pick a text generation model in Settings → Chats → Models and names.",
  );

const briefCostsExtra = () =>
  notSent(
    "generateHandoffBrief",
    "The account for this text can cost extra, so no brief was written.",
  );

const REVIEW_GUIDE_NEEDS_AGENT =
  "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Projects & code.";

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateHandoffBrief"
  | "generateTranscriptionPostProcessing";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    input: {
      readonly modelSelection: ModelSelection | null;
      readonly chatModelSelection?: ModelSelection | null | undefined;
      readonly projectId?: ProjectId | null | undefined;
    },
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    const chosen = input.modelSelection;
    const textGenerator =
      chosen === null ? undefined : yield* textGenerators.runner(chosen.instanceId);
    const job = operation === "generateHandoffBrief" ? "brief" : "short";
    if (job === "brief" && textGenerator !== undefined) return yield* briefCostsExtra();
    if (chosen !== null && textGenerator !== undefined && operation !== "generateReviewGuide") {
      return yield* invoke(
        TextGenerationOperations.fromRunner("TextGenerator", textGenerator),
        chosen,
      );
    }
    const instances = yield* registry.listInstances;
    const snapshots = yield* Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    let selection = chosen;
    if (chosen === null) {
      const projectId = input.projectId ?? null;
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({ operation, detail: "Could not read model settings.", cause }),
        ),
      );
      selection = resolveAccountTextModel({
        settings: resolveProjectSettings(settings, projectId).settings,
        projectId,
        providers: snapshots,
        chat: input.chatModelSelection ?? null,
        now,
        job,
      });
    } else {
      const provider = snapshots.find((candidate) => candidate.instanceId === chosen.instanceId);
      if (provider?.enabled === false) {
        return yield* notSent(
          operation,
          "The account chosen for this text is turned off. Turn it on in Settings → Accounts & limits, or pick another model.",
        );
      }
      // A limit can cover one model only; the same account's other models are still the person's pick.
      if (exhaustedUsageWindow(provider, now, chosen.model)) {
        selection = resolveModelOnAccount(chosen, snapshots, now, job);
        if (selection === null) {
          return yield* notSent(
            operation,
            "The account chosen for this text reached its usage limit. Wait for the reset, or pick another model.",
          );
        }
      }
    }
    if (selection === null) return yield* noTextModel(operation);
    const { instanceId } = selection;
    if (job === "brief") {
      // Nobody asked for this text at this moment, so it may never add to a bill.
      const account = snapshots.find((candidate) => candidate.instanceId === instanceId);
      if (account === undefined || !paidByPlan(account)) return yield* briefCostsExtra();
    }
    const investigates = instances.some(
      (instance) => instance.instanceId === instanceId && instance.investigatesCheckout === true,
    );
    if (operation === "generateReviewGuide" && !investigates) {
      return yield* notSent(operation, REVIEW_GUIDE_NEEDS_AGENT);
    }
    const target = selection;
    return yield* installationGate.execute(
      instanceId,
      resolveInstance(registry, operation, instanceId).pipe(
        Effect.flatMap((service) => invoke(service, target)),
      ),
    );
  });
  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate("generateCommitMessage", input, (service, modelSelection) =>
        service.generateCommitMessage({ ...input, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate("generatePrContent", input, (service, modelSelection) =>
        service.generatePrContent({ ...input, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function (input) {
      return generate("generateBranchName", input, (service, modelSelection) =>
        service.generateBranchName({ ...input, modelSelection }),
      );
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate("generateReviewGuide", input, (service, modelSelection) =>
        service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateHandoffBrief: Effect.fn("TextGeneration.generateHandoffBrief")(function (input) {
      return generate("generateHandoffBrief", input, (service, modelSelection) =>
        service.generateHandoffBrief({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate("generateTranscriptionPostProcessing", input, (service, modelSelection) =>
        service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      return generate("generateThreadTitle", input, (textGeneration, modelSelection) =>
        Effect.gen(function* () {
          const linkedContext =
            input.linkedContext ??
            (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
              Effect.provideService(
                SourceControlProviderRegistry.SourceControlProviderRegistry,
                sourceControl,
              ),
            ));
          return yield* textGeneration.generateThreadTitle({
            ...input,
            linkedContext,
            modelSelection,
          });
        }),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);
