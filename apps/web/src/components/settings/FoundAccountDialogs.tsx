import { errorDisplayMessage } from "@concordia/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@concordia/client-runtime/state/runtime";
import {
  type EnvironmentId,
  FoundAccountError,
  type ProviderInstanceId,
} from "@concordia/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import { useState, type ReactNode } from "react";

import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { AccountIdentity } from "./FoundAccountIdentity";
import type { FoundAccountRow } from "./foundAccounts.logic";

type Reason = FoundAccountError["reason"];
const isFoundAccountError = Schema.is(FoundAccountError);

/** The server's own words for each refusal, in the reader's language. */
export const FOUND_ACCOUNT_REASONS: Record<Reason, string> = {
  gone: msg("This account is no longer there. The list is up to date again."),
  default: msg(
    "This is the provider's standard folder. Other programs use it too, such as the command in a terminal, so Concordia never removes it.",
  ),
  concordia: msg("Concordia uses this account. Stop using it first."),
  chosen: msg(
    "Someone chose this folder by hand or named it in CLAUDE_CONFIG_DIR or CODEX_HOME, so Concordia does not remove it. Delete it yourself if nothing else needs it.",
  ),
  shared: msg(
    "Another account keeps some of its files in this folder, so Concordia does not remove it.",
  ),
  sharedUnknown: msg(
    "Concordia could not check whether another account keeps files in this folder. Nothing was moved.",
  ),
  unreachable: msg("Concordia cannot open this folder, or it is a link to another place."),
  inUse: msg(
    "A program is using this account right now. Close Claude, Codex and terminals that use it, then try again. Nothing was moved.",
  ),
  useUnknown: msg(
    "Concordia could not check whether a program uses this account. Nothing was moved.",
  ),
  noRecycleBin: msg(
    "The recycle bin is not available for this folder, and Concordia does not delete it for good. Nothing was moved.",
  ),
  failed: msg("That did not work. Look at the list again."),
};

function Failure({ children }: { readonly children: string | null }) {
  return children === null ? null : (
    <p role="alert" className="text-sm text-destructive-foreground">
      {children}
    </p>
  );
}

function Question({
  title,
  children,
  footer,
  onClose,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly footer: ReactNode;
  readonly onClose: () => void;
}) {
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription render={<div className="space-y-2" />}>
            {children}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>{footer}</AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** Asks before Concordia lets go of an account. Its folder is not touched. */
export function StopUsingDialog({
  environmentId,
  row,
  instanceId,
  beforeRemoval = false,
  onClose,
  onStopped,
}: {
  readonly environmentId: EnvironmentId;
  readonly row: FoundAccountRow;
  readonly instanceId: ProviderInstanceId;
  /** The person asked to remove the folder, which comes after this. */
  readonly beforeRemoval?: boolean;
  readonly onClose: () => void;
  readonly onStopped: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = async () => {
    setPending(true);
    setError(null);
    const result = await persist({ operation: "remove", instanceId });
    // Stays pending: a removal goes on with the next question once the list has caught up.
    if (result._tag === "Success") return onStopped();
    setPending(false);
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(
      (failure instanceof Error ? errorDisplayMessage(failure, m) : null) ??
        gt`Could not save this. Try again.`,
    );
  };
  return (
    <Question
      title={gt`Stop using “${{ name: row.name }}” in Concordia?`}
      onClose={onClose}
      footer={
        <>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button disabled={pending} onClick={() => void stop()}>
            <T>Stop using</T>
          </Button>
        </>
      }
    >
      <AccountIdentity row={row} />
      <p>
        <T>
          Your chats stay in Concordia and continue with another account. Settings you made on this
          account's card are lost.
        </T>
      </p>
      <p>
        {beforeRemoval
          ? gt`Next you can remove its folder.`
          : gt`Its folder and sign-in stay on the computer, so you can use it again later.`}
      </p>
      <Failure>{error}</Failure>
    </Question>
  );
}

/** Says what a new sign-in does and what it leaves behind, before the Add account window opens. */
export function MoveAccountDialog({
  row,
  onClose,
  onSignIn,
}: {
  readonly row: FoundAccountRow;
  readonly onClose: () => void;
  readonly onSignIn: () => void;
}) {
  const gt = useGT();
  return (
    <Question
      title={gt`Move this ${{ provider: row.provider }} account into Concordia?`}
      onClose={onClose}
      footer={
        <>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button onClick={onSignIn}>
            <T>Sign in again</T>
          </Button>
        </>
      }
    >
      <AccountIdentity row={row} />
      <p>
        <T>
          You sign in once more, and Concordia keeps that sign-in in a new folder of its own. No
          other program uses it.
        </T>
      </p>
      <p>
        <T>
          <strong className="font-medium text-foreground">Stays behind:</strong> the chats and
          settings in the old folder. They are not copied, and the new account cannot open them.
        </T>
      </p>
      <p>
        {row.account.keepReason === "default"
          ? gt`The old folder stays, because other programs use it.`
          : gt`After that you can remove the old folder.`}
      </p>
    </Question>
  );
}

/**
 * Leads to an empty place in the list: first out of Concordia, if it is used there, then to the
 * recycle bin. Follows the live list, so it never offers a step the server would refuse.
 */
export function RemoveAccountDialog({
  environmentId,
  remoteLabel,
  row,
  replaced,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  /** The computer's name, unless the person sits in front of it. */
  readonly remoteLabel: string | null;
  readonly row: FoundAccountRow;
  /** A new sign-in just took over from this account. */
  readonly replaced: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const removeAccount = useAtomCommand(serverEnvironment.removeFoundAccount, {
    reportFailure: false,
    reportDefect: false,
  });
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState<Reason | null>(null);
  const { account, provider } = row;

  if (account.keepReason === "concordia" && row.canStopUsing) {
    return (
      <StopUsingDialog
        // Accounts can share the folder. Each one is a question of its own, not the answered one.
        key={account.usedBy[0]}
        environmentId={environmentId}
        row={row}
        instanceId={account.usedBy[0]!}
        beforeRemoval
        onClose={onClose}
        // The list answers with the account out of Concordia, which brings up the next question.
        onStopped={() => {}}
      />
    );
  }
  if (account.keepReason !== null && !pending) {
    return (
      <Question
        title={replaced ? gt`The old folder stays` : gt`This account cannot be removed`}
        onClose={onClose}
        footer={
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Close</T>
          </AlertDialogClose>
        }
      >
        <p>
          {account.keepReason === "concordia"
            ? gt`This is the first ${{ provider }} account in Concordia, which is always there. Choose another folder on its card first.`
            : m(FOUND_ACCOUNT_REASONS[account.keepReason])}
        </p>
      </Question>
    );
  }

  const remove = async () => {
    setPending(true);
    setReason(null);
    const result = await removeAccount({ environmentId, input: { accountId: account.id } });
    setPending(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`${{ provider }} account removed`,
        description:
          remoteLabel === null
            ? gt`Its folder is in the recycle bin.`
            : gt`Its folder is in the recycle bin of ${{ environment: remoteLabel }}.`,
      });
      onClose();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setReason(isFoundAccountError(failure) ? failure.reason : "failed");
  };
  return (
    <Question
      title={
        replaced
          ? gt`Remove the old ${{ provider }} account?`
          : gt`Remove this ${{ provider }} account?`
      }
      onClose={onClose}
      footer={
        <>
          <AlertDialogClose render={<Button variant="outline" />}>
            {replaced ? gt`Keep it` : gt`Cancel`}
          </AlertDialogClose>
          <Button variant="destructive" disabled={pending} onClick={() => void remove()}>
            <T>Move to recycle bin</T>
          </Button>
        </>
      }
    >
      <AccountIdentity row={row} />
      <p>
        {remoteLabel === null
          ? gt`Its folder goes to the recycle bin, with the sign-in, the settings and all chats made there.`
          : gt`Its folder goes to the recycle bin of ${{ environment: remoteLabel }}, with the sign-in, the settings and all chats made there.`}
      </p>
      <p>
        <T>Until you empty the recycle bin, you can put it back from there.</T>
      </p>
      <Failure>{reason === null ? null : m(FOUND_ACCOUNT_REASONS[reason])}</Failure>
    </Question>
  );
}
