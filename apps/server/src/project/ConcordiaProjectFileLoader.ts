import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ConcordiaProjectFile } from "@concordia/contracts";
import {
  findProjectFile,
  ConcordiaProjectFileFromJson,
} from "@concordia/shared/concordiaProjectFile";

const decodeConcordiaProjectFileJson = Schema.decodeEffect(ConcordiaProjectFileFromJson);

export class ConcordiaProjectFileLoadError extends Schema.TaggedError<ConcordiaProjectFileLoadError>()(
  "ConcordiaProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} the project file at ${this.filePath}.`;
  }
}

export class ConcordiaProjectFileLoader extends Context.Service<
  ConcordiaProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<ConcordiaProjectFile>>;
  }
>()("concordia/project/ConcordiaProjectFileLoader") {}

const logConcordiaProjectFileLoadError = (error: ConcordiaProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: ConcordiaProjectFileLoader["Service"]["load"] = Effect.fn(
    "ConcordiaProjectFileLoader.load",
  )(
    function* (workspaceRoot) {
      const file = yield* findProjectFile((name) => {
        const filePath = path.join(workspaceRoot, name);
        return fileSystem.readFileString(filePath).pipe(
          Effect.catchTags({
            PlatformError: (cause) =>
              cause.reason._tag === "NotFound"
                ? Effect.succeed(null)
                : Effect.fail(
                    new ConcordiaProjectFileLoadError({
                      operation: "read",
                      workspaceRoot,
                      filePath,
                      cause,
                    }),
                  ),
          }),
        );
      });
      if (file === null) return Option.none<ConcordiaProjectFile>();
      return yield* decodeConcordiaProjectFileJson(file.value).pipe(
        Effect.asSome,
        Effect.mapError(
          (cause) =>
            new ConcordiaProjectFileLoadError({
              operation: "decode",
              workspaceRoot,
              filePath: path.join(workspaceRoot, file.name),
              cause,
            }),
        ),
      );
    },
    Effect.catch((error) =>
      logConcordiaProjectFileLoadError(error).pipe(Effect.as(Option.none<ConcordiaProjectFile>())),
    ),
  );

  return ConcordiaProjectFileLoader.of({ load });
});

export const layer = Layer.effect(ConcordiaProjectFileLoader, make);
