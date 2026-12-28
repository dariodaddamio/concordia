import { type SensorProps, TouchSensor, type TouchSensorOptions } from "@dnd-kit/core";
import type { PointerEvent as ReactPointerEvent } from "react";

import { SidebarPointerSensor } from "../Sidebar.pointer";

/** Mouse and pen. Touch has its own sensor, which waits for a hold so a swipe still scrolls. */
export class QueuedRunPointerSensor extends SidebarPointerSensor {
  static override activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: ReactPointerEvent) =>
        nativeEvent.pointerType !== "touch" && nativeEvent.isPrimary && nativeEvent.button === 0,
    },
  ];
}

type QueuedRunTouchOptions = TouchSensorOptions & {
  readonly onAttach: (sensor: { readonly cancel: () => void }) => void;
};

export class QueuedRunTouchSensor extends TouchSensor {
  constructor(props: SensorProps<QueuedRunTouchOptions>) {
    super(props);
    props.options.onAttach({ cancel: () => this["handleCancel"]() });
  }
}
