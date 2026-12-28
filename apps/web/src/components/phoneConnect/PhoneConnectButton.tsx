import { useGT } from "gt-react";
import { SmartphoneIcon } from "lucide-react";
import { type ReactNode, useEffect, useId } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { PhoneConnectPanel } from "./PhoneConnectPanel";
import {
  leavePhoneSetup,
  registerPhoneConnectButton,
  setPhoneConnectOpen,
  usePhoneConnectButtonStore,
  usePhoneSetupStore,
} from "./phoneConnectStore";
import { usePhoneConnectAccess } from "./usePhoneConnectAccess";

/** Shows a QR code that opens Concordia on a phone, or the way to get there. */
export function PhoneConnectButton() {
  const access = usePhoneConnectAccess();
  return access ? (
    <PhoneConnectPopover
      renderPanel={(onLeave) => <PhoneConnectPanel access={access} onLeave={onLeave} />}
    />
  ) : null;
}

export function PhoneConnectPopover({
  renderPanel,
}: {
  readonly renderPanel: (onLeave: () => void) => ReactNode;
}) {
  const gt = useGT();
  const id = useId();
  const view = useOwnerWindow();
  const open = usePhoneConnectButtonStore((state) => state.openId === id);
  const label = gt`Connect your phone`;
  // oxlint-disable-next-line concordia/no-unreasoned-state-sync -- tells the palette which windows have the button on screen
  useEffect(() => {
    const unregister = registerPhoneConnectButton(id, view);
    if (view === window && usePhoneSetupStore.getState().resumed) setPhoneConnectOpen(id, true);
    return unregister;
  }, [id, view]);
  const close = () => {
    leavePhoneSetup();
    setPhoneConnectOpen(id, false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next, { reason }) => {
        if (next) return setPhoneConnectOpen(id, true);
        // A starting page moves the focus around, which must not close what opened by itself.
        if (reason === "focus-out" && usePhoneSetupStore.getState().resumed) return;
        close();
      }}
    >
      <SharedTooltipTrigger render={<span className="flex shrink-0" />} label={label} side="bottom">
        <PopoverTrigger
          render={<Button size="sm" variant="ghost" data-phone-connect-button aria-label={label} />}
        >
          <SmartphoneIcon aria-hidden className="size-4" />
        </PopoverTrigger>
      </SharedTooltipTrigger>
      <PopoverPopup side="bottom" align="end" width="md" touchBackdrop>
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        {renderPanel(close)}
      </PopoverPopup>
    </Popover>
  );
}
