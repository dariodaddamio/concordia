import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import { type EnvironmentId, type FoundAccount, FoundAccountError } from "@concordia/contracts";
import { useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import { useRef, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { FOUND_ACCOUNT_REASONS } from "./FoundAccountDialogs";
import { type FoundAccountRow, newAccountName } from "./foundAccounts.logic";

const isFoundAccountError = Schema.is(FoundAccountError);
const QUIET = { reportFailure: false, reportDefect: false } as const;

/** Starts to use a found account, one at a time. The way there is the same in Settings and Welcome. */
export function useAdoptAccount(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const startUsing = useAtomCommand(serverEnvironment.adoptFoundAccount, QUIET);
  const askSignIn = useAtomCommand(serverEnvironment.checkFoundAccountSignIn, QUIET);
  const [adopting, setAdopting] = useState<FoundAccount["id"] | null>(null);
  const busyRef = useRef(false);

  /** Resolves with the account's instance and name, or null when it did not work; a message says why. */
  const adopt = async (row: FoundAccountRow, rows: ReadonlyArray<FoundAccountRow>) => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setAdopting(row.account.id);
    const accountId = row.account.id;
    let named = row;
    // Without a name of its own, the account is named after its email, which only its CLI knows.
    if (row.instanceId === null && row.signIn === "unchecked") {
      const asked = await askSignIn({ environmentId, input: { accountId } });
      if (asked._tag === "Success") named = { ...row, email: asked.value.email ?? null };
    }
    const name = newAccountName(named, rows);
    const result = await startUsing({ environmentId, input: { accountId, displayName: name } });
    busyRef.current = false;
    setAdopting(null);
    if (result._tag === "Success") return { instanceId: result.value.instanceId, name };
    if (isAtomCommandInterrupted(result)) return null;
    const failure = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: gt`Could not use this account`,
      description: m(
        FOUND_ACCOUNT_REASONS[isFoundAccountError(failure) ? failure.reason : "failed"],
      ),
    });
    return null;
  };
  return { adopting, adopt };
}
