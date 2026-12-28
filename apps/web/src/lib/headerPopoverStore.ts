import { create } from "zustand";

interface MountedButton {
  readonly id: string;
  readonly view: Window;
}

/**
 * State for a header button that opens a popover: which one is open, and which windows have
 * the button on screen, so a command can open it from elsewhere. A window shows one at a time.
 */
export function createHeaderPopoverStore() {
  const useStore = create<{ readonly openId: string | null }>(() => ({ openId: null }));
  const mounted: MountedButton[] = [];
  let openWhenMounted = false;

  const setOpen = (id: string, open: boolean): void => {
    useStore.setState((state) =>
      open ? { openId: id } : state.openId === id ? { openId: null } : state,
    );
  };

  const register = (id: string, view: Window): (() => void) => {
    const button = { id, view };
    mounted.push(button);
    if (openWhenMounted && view === window) {
      openWhenMounted = false;
      setOpen(id, true);
    }
    return () => {
      mounted.splice(mounted.indexOf(button), 1);
      setOpen(id, false);
    };
  };

  /**
   * Opens or closes the popover in `view`. On a page without the button, `showButton` goes to
   * one that has it, and the popover opens there.
   */
  const toggle = (view: Window, showButton: () => void): void => {
    const button = mounted.findLast((candidate) => candidate.view === view);
    if (button === undefined) {
      openWhenMounted = view === window;
      showButton();
      return;
    }
    setOpen(button.id, useStore.getState().openId !== button.id);
  };

  return { useStore, setOpen, register, toggle };
}
