import { useGT } from "gt-react";
import { SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { PhoneConnectPanel } from "./PhoneConnectPanel";
import { leavePhoneSetup } from "./phoneConnectStore";
import { usePhoneConnectAccess } from "./usePhoneConnectAccess";

/** The flow of the phone button in the header, from a page. `reason` says why it is not offered. */
export function useShowPhoneCode() {
  const gt = useGT();
  const access = usePhoneConnectAccess();
  const isPhoneScreen = useMediaQuery("max-sm");
  const [open, setOpen] = useState(false);
  const close = () => {
    leavePhoneSetup();
    setOpen(false);
  };
  if (!access) {
    return {
      button: null,
      reason: isPhoneScreen
        ? gt`Open this page on the computer to see the code. This screen is too small for a second device.`
        : gt`This connection may not add devices. Open Concordia on the computer it runs on.`,
    };
  }
  return {
    button: (
      <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <PopoverTrigger render={<Button size="sm" variant="outline" />}>
          <SmartphoneIcon aria-hidden />
          {gt`Show the code`}
        </PopoverTrigger>
        <PopoverPopup side="bottom" align="end" width="md" touchBackdrop>
          <PopoverTitle className="sr-only">{gt`Connect your phone`}</PopoverTitle>
          <PhoneConnectPanel access={access} onLeave={close} />
        </PopoverPopup>
      </Popover>
    ),
    reason: null,
  };
}
