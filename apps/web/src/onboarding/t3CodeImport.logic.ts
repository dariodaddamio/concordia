import {
  type ClientSettings,
  ClientSettingsSchema,
  type ClientSettingsPatch,
  DEFAULT_CLIENT_SETTINGS,
} from "@concordia/contracts";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

const decodeClientSettings = Schema.decodeUnknownExit(ClientSettingsSchema);

/** T3 Code's own app settings, only where this app still has the default. */
export function clientSettingsPatch(
  copied: Readonly<Record<string, unknown>>,
  current: ClientSettings,
): ClientSettingsPatch {
  const decoded = decodeClientSettings(copied);
  if (Exit.isFailure(decoded)) return {};
  return Object.fromEntries(
    Object.keys(copied).flatMap((name) => {
      const key = name as keyof ClientSettings;
      return Equal.equals(current[key], DEFAULT_CLIENT_SETTINGS[key])
        ? [[key, decoded.value[key]]]
        : [];
    }),
  );
}
