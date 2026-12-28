import { OPTIONAL_NAVIGATION_ENTRIES } from "@concordia/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
} from "./useLocalStorage";

// "feedback" was an entry until 0.3.0. Refusing it would bring back everything else someone hid.
const HiddenNavigationEntries = Schema.Array(
  Schema.Literals([...OPTIONAL_NAVIGATION_ENTRIES, "feedback"]),
);
const DEFAULT_HIDDEN_ENTRIES: typeof HiddenNavigationEntries.Type = [];

const STORAGE_KEY = "concordia.hiddenNavigationEntries";

export const readHiddenNavigationEntries = () =>
  readLocalStorageValue(STORAGE_KEY, DEFAULT_HIDDEN_ENTRIES, HiddenNavigationEntries);

export const subscribeHiddenNavigationEntries = (onChange: () => void) =>
  subscribeLocalStorageKey(STORAGE_KEY, onChange);

export function useHiddenNavigationEntries() {
  return useLocalStorage(STORAGE_KEY, DEFAULT_HIDDEN_ENTRIES, HiddenNavigationEntries);
}
