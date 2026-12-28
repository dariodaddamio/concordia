type OpenFeedback = (options?: { readonly error?: string }) => Promise<void>;

let opener: OpenFeedback | null = null;

export const setFeedbackOpener = (open: OpenFeedback): void => {
  opener = open;
};

/** Apart from the dialog's own code, which itself imports parts that offer this, such as toasts. */
export const openFeedback: OpenFeedback = async (options) => opener?.(options);
