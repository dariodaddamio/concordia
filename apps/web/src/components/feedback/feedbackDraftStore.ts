import type { EnvironmentId, FeedbackSendError, FeedbackTarget } from "@concordia/contracts";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import { emptyFeedbackDraft, type FeedbackDraft, type FeedbackPicture } from "./feedback.logic";

const DATABASE_NAME = "concordia:feedback";
const STORE_NAME = "draft";
// Apart, so that a keystroke does not write the pictures again.
const TEXT_KEY = "text";
const PICTURES_KEY = "pictures";

type StoredText = Omit<FeedbackDraft, "pictures">;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.addEventListener("upgradeneeded", () => request.result.createObjectStore(STORE_NAME));
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error));
  });
}

async function withStore<A>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<A>,
): Promise<A> {
  const database = await openDatabase();
  try {
    return await new Promise<A>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = use(transaction.objectStore(STORE_NAME));
      transaction.addEventListener("complete", () => resolve(request.result));
      transaction.addEventListener("abort", () => reject(transaction.error));
    });
  } finally {
    database.close();
  }
}

let writes: Promise<unknown> = Promise.resolve();
const write = (key: string, value: unknown) => {
  writes = writes
    .then(() => withStore("readwrite", (store) => store.put(value, key)))
    // Without storage, as in a private window, the draft lives as long as the page.
    .catch(() => undefined);
};

interface FeedbackState {
  /** Set while the dialog is open. */
  readonly request: {
    /** The window as it was before the dialog covered it. Attached only when the person asks. */
    readonly windowPicture: File | null;
    readonly page: string;
    /** What went wrong, when the dialog was opened from an error. */
    readonly error: string | null;
  } | null;
  /** The server that sends, or why none can. Null while they are asked. */
  readonly target:
    | (FeedbackTarget & { readonly environmentId: EnvironmentId })
    | { readonly status: "no-server"; readonly repository: string }
    | null;
  /** "What happened just now" is being put together. */
  readonly collecting: boolean;
  readonly failure: FeedbackSendError["reason"] | "unknown" | null;
  /** Null until what an earlier session left has been read. */
  readonly draft: FeedbackDraft | null;
  readonly sending: boolean;
  /** The issue the last feedback became, until the dialog opens for the next one. */
  readonly sentUrl: string | null;
}

export const useFeedbackStore = create<FeedbackState>(() => ({
  request: null,
  target: null,
  collecting: false,
  failure: null,
  draft: null,
  sending: false,
  sentUrl: null,
}));

let loading: Promise<void> | null = null;

export function loadFeedbackDraft(): Promise<void> {
  loading ??= (async () => {
    const [text, pictures] = await Promise.all([
      withStore<StoredText | undefined>("readonly", (store) => store.get(TEXT_KEY)),
      withStore<ReadonlyArray<FeedbackPicture> | undefined>("readonly", (store) =>
        store.get(PICTURES_KEY),
      ),
    ]).catch(() => [undefined, undefined]);
    useFeedbackStore.setState({
      draft:
        text === undefined
          ? emptyFeedbackDraft(randomUUID())
          : { ...text, pictures: pictures ?? [] },
    });
  })();
  return loading;
}

/** Changes the draft with this id. One that was sent or cleared meanwhile stays as it is. */
export function editFeedbackDraft(
  id: string,
  edit: (draft: FeedbackDraft) => Partial<Omit<FeedbackDraft, "id">>,
): void {
  const { draft } = useFeedbackStore.getState();
  if (draft === null || draft.id !== id) return;
  const next = { ...draft, ...edit(draft) };
  useFeedbackStore.setState({ draft: next });
  const { pictures, ...text } = next;
  write(TEXT_KEY, text);
  if (pictures !== draft.pictures) write(PICTURES_KEY, pictures);
}

export function clearFeedbackDraft(): void {
  const { pictures, ...text } = emptyFeedbackDraft(randomUUID());
  useFeedbackStore.setState({ draft: { ...text, pictures } });
  write(TEXT_KEY, text);
  write(PICTURES_KEY, pictures);
}
