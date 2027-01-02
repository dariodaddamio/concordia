import { useNativeTitlebarHeight } from "~/lib/windowControlsOverlay";

// Base UI's default, restated because a padding object zeroes the sides it omits.
const COLLISION_PADDING = 5;

/** Keeps a popup inside the window and below the native title bar, whose buttons paint over the page. */
export function usePopupCollisionPadding(padding = COLLISION_PADDING) {
  const titlebarHeight = useNativeTitlebarHeight();
  return {
    top: padding + titlebarHeight,
    right: padding,
    bottom: padding,
    left: padding,
  };
}
