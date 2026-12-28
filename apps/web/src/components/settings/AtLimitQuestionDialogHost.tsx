import { DialogWindow } from "../DialogWindow";
import { AtLimitQuestionDialog } from "./AtLimitQuestion";
import { closeOpenAtLimitQuestion, useOpenAtLimitQuestion } from "./atLimitQuestionStore";

/** At the root, because the list behind the bell closes when one of its items opens. */
export function AtLimitQuestionDialogHost() {
  const environmentId = useOpenAtLimitQuestion((state) => state.environmentId);
  if (environmentId === null) return null;
  return (
    <DialogWindow key={environmentId} onWindowClosed={closeOpenAtLimitQuestion}>
      <AtLimitQuestionDialog environmentId={environmentId} onClose={closeOpenAtLimitQuestion} />
    </DialogWindow>
  );
}
