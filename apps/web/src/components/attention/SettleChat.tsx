import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@concordia/contracts";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { useEnvironmentScope } from "../../state/session";
import { RowAction } from "./RowAction";

/** The way out for a chat the user is done with; a chat that runs again leaves the list by itself. */
export function SettleChat({
  threadRef: { environmentId, threadId },
}: {
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const { settleThread } = useThreadActions();
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [settling, setSettling] = useState(false);
  return (
    <RowAction
      label={gt`Settle chat`}
      icon={<CheckIcon />}
      disabled={!allowed || settling}
      onClick={() => {
        setSettling(true);
        void settleThread({ environmentId, threadId }).then((result) => {
          if (result._tag === "Failure") setSettling(false);
        });
      }}
    />
  );
}
