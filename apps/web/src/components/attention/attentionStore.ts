import { createHeaderPopoverStore } from "../../lib/headerPopoverStore";

const store = createHeaderPopoverStore();

/** The button whose list is open. */
export const useAttentionStore = store.useStore;
export const setAttentionOpen = store.setOpen;
export const registerAttentionButton = store.register;
export const toggleAttentionList = store.toggle;
