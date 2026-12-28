import type { EnvironmentId } from "@concordia/contracts";
import * as Schema from "effect/Schema";

import { SetupStep } from "./setupDecisions.logic";

/**
 * A computer's project choices on the Welcome page. They are stored until setup finishes, so a
 * visit to Settings or an app restart during setup keeps them.
 */
export const WelcomeImportSelection = Schema.Struct({
  // Projects listed when the selection changed; projects found later get the defaults.
  knownKeys: Schema.Array(Schema.String),
  keys: Schema.Array(Schema.String),
  // Unchecking the main box also leaves out projects found later, until it is checked again.
  optedOut: Schema.Boolean,
});
export type WelcomeImportSelection = typeof WelcomeImportSelection.Type;

export const StoredWelcomeImportSelection = Schema.NullOr(WelcomeImportSelection);

export const welcomeImportSelectionKey = (environmentId: EnvironmentId) =>
  `concordia:welcome-import-selection:${environmentId}`;

/** The questions after Start and the open one, so a quit in the middle comes back to it. */
export const SetupProgress = Schema.Struct({ steps: Schema.Array(SetupStep), open: Schema.Int });
export type SetupProgress = typeof SetupProgress.Type;

export const StoredSetupProgress = Schema.NullOr(SetupProgress);

export const setupProgressKey = (environmentId: EnvironmentId) =>
  `concordia:setup-progress:${environmentId}`;
