import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  LEGACY_PROJECT_FILE_NAME,
  CONCORDIA_PROJECT_FILE_NAME,
  ConcordiaProjectFile,
} from "@concordia/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const ConcordiaProjectFileFromJson = fromLenientJson(ConcordiaProjectFile);

const decodeConcordiaProjectFile = Schema.decodeExit(ConcordiaProjectFileFromJson);

export function parseConcordiaProjectFile(contents: string): ConcordiaProjectFile | null {
  const decoded = decodeConcordiaProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

/** The project's file by the first of its names that `read` finds; `read` gives null for a missing one. */
export const findProjectFile = <A, E, R>(
  read: (name: string) => Effect.Effect<A | null, E, R>,
): Effect.Effect<{ readonly name: string; readonly value: A } | null, E, R> => {
  const named = (name: string) =>
    Effect.map(read(name), (value) => (value === null ? null : { name, value }));
  return Effect.filterOrElse(
    named(CONCORDIA_PROJECT_FILE_NAME),
    (found) => found !== null,
    () => named(LEGACY_PROJECT_FILE_NAME),
  );
};
