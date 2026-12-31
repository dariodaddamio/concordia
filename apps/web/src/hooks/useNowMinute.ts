import { minuteTick } from "@concordia/client-runtime/clock";
import { useSyncExternalStore } from "react";

export function useNowMinute(): string {
  return useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot, minuteTick.getSnapshot);
}

/** Whether a full minute has passed since `time`, checked as the minute turns. */
export function useMinuteHasPassed(time: number | undefined): boolean {
  const read = () =>
    time !== undefined && Date.parse(`${minuteTick.getSnapshot()}:00.000Z`) - time >= 60_000;
  return useSyncExternalStore(minuteTick.subscribe, read, read);
}
