import { type T3CodeImportEvent, WS_METHODS } from "@concordia/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import type * as EnvironmentSessions from "./environmentSessions.ts";
import { runStreamGuarded } from "../rpc/client.ts";
import { createCommandPermissions } from "./commandPermissions.ts";
import {
  createEnvironmentCommand,
  createEnvironmentRpcCommand,
  runEnvironmentCommand,
} from "./runtime.ts";

export type T3CodeImportProgress = Extract<T3CodeImportEvent, { readonly type: "progress" }>;

export function createT3CodeImportCommands<R, ER>(
  runtime: Atom.AtomRuntime<
    EnvironmentRegistry.EnvironmentRegistry | EnvironmentSessions.EnvironmentSessions | R,
    ER
  >,
) {
  const permissions = createCommandPermissions(runtime, WS_METHODS.t3CodeImportRun);
  return {
    preview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:t3-code-import:preview",
      tag: WS_METHODS.t3CodeImportPreview,
    }),
    /** Resolves to the `finished` event; progress goes to the caller on the way. */
    run: {
      ...createEnvironmentCommand(runtime, {
        label: "environment-data:t3-code-import:run",
        execute: (
          input: {
            readonly clientSettings: boolean;
            readonly onProgress: (progress: T3CodeImportProgress) => void;
          },
          _registry,
          environmentId,
        ) => {
          const request = { clientSettings: input.clientSettings };
          return runEnvironmentCommand(
            environmentId,
            runStreamGuarded(WS_METHODS.t3CodeImportRun, request).pipe(
              Stream.tap((event) =>
                Effect.sync(() => {
                  if (event.type === "progress") input.onProgress(event);
                }),
              ),
              Stream.runLast,
            ),
            { method: WS_METHODS.t3CodeImportRun, input: request },
          ).pipe(
            Effect.map((last) =>
              Option.isSome(last) && last.value.type === "finished" ? last.value : null,
            ),
          );
        },
      }),
      permissionAtom: permissions.permissionAtom,
    },
  };
}
