import { T } from "gt-react";

import {
  closeComputerActivityDialog,
  useComputerActivityDialog,
} from "../../state/computerActivity";
import { DialogWindow } from "../DialogWindow";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { ComputerActivityPanel } from "./ComputerActivityPanel";

/** For a phone, where it is a sheet, and for every way in that has no meter to open from. */
export function ComputerActivityDialogHost() {
  const request = useComputerActivityDialog();
  return (
    <DialogWindow open={request !== null} onWindowClosed={closeComputerActivityDialog}>
      <Dialog
        open={request !== null}
        onOpenChange={(open) => {
          if (!open) closeComputerActivityDialog();
        }}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>What the computer is busy with</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {request === null ? null : (
              <ComputerActivityPanel
                environmentId={request.environmentId}
                onLeave={closeComputerActivityDialog}
              />
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </DialogWindow>
  );
}
