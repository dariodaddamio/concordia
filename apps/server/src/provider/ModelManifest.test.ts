import { assert, it } from "@effect/vitest";
import { modelStrength } from "@concordia/shared/modelStandIns";
import * as Effect from "effect/Effect";

import * as ModelManifest from "./ModelManifest.ts";

it.effect("keeps serving the bundled catalog when refreshed", () =>
  Effect.gen(function* () {
    const manifest = yield* ModelManifest.ModelManifest;
    assert.strictEqual(yield* manifest.current, ModelManifest.BUNDLED_MODEL_MANIFEST);
    assert.strictEqual(yield* manifest.refresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
    assert.strictEqual(yield* manifest.forceRefresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
    assert.strictEqual(yield* manifest.refreshOnDemand, ModelManifest.BUNDLED_MODEL_MANIFEST);
  }).pipe(Effect.provide(ModelManifest.layerBundledOnly)),
);

it.each(["claudeAgent", "codex"])(
  "knows a stand-in for the strongest to the smallest current model of %s",
  (driver) => {
    const strengths = (ModelManifest.BUNDLED_MODEL_MANIFEST.currentModels[driver] ?? []).flatMap(
      (slug) => modelStrength(slug) ?? [],
    );
    assert.deepEqual(strengths, [0, 1, 2, 3]);
  },
);
