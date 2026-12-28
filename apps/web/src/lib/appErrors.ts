const KEPT = 20;

export interface AppError {
  readonly at: number;
  readonly text: string;
}

const errors: AppError[] = [];

const textOf = (error: unknown) =>
  error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);

/** Remembers the last errors nothing in the app handled, in memory only, for feedback. */
export function startRememberingAppErrors(): () => void {
  const remember = (error: unknown) => {
    errors.push({ at: Date.now(), text: textOf(error) });
    if (errors.length > KEPT) errors.shift();
  };
  const onError = (event: ErrorEvent) => remember(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => remember(event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

export const readAppErrors = (since: number): ReadonlyArray<AppError> =>
  errors.filter(({ at }) => at >= since);
