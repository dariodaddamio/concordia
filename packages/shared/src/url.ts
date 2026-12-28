// `URL.parse` and `URL.canParse` are missing before Safari 17/18, and client code ships unpolyfilled.
export function parseUrl(value: string, base?: string): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

/** The origin links use when a build sets no hosted app of its own: this machine's server. */
export const DEFAULT_HOSTED_APP_URL = "http://127.0.0.1:3873";
