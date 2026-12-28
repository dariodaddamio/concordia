import { createAuthEnvironmentAtoms } from "@concordia/client-runtime/state/auth";
import {
  AuthAccessWriteScope,
  type AuthGrantScope,
  type EnvironmentId,
} from "@concordia/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { readEnvironmentScope } from "./session";

export const authEnvironment = createAuthEnvironmentAtoms(connectionAtomRuntime);

/** Whether this session may still hand out a link with these scopes. The server has the last word. */
export function canCreatePairingLink(
  environmentId: EnvironmentId,
  scopes: ReadonlyArray<AuthGrantScope>,
): boolean {
  return [AuthAccessWriteScope, ...scopes].every((scope) =>
    readEnvironmentScope(environmentId, scope),
  );
}
