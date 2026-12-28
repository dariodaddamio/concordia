function redactUrl(match: string): string {
  const trailing = /[),.;!?]+$/u.exec(match)?.[0] ?? "";
  const candidate = trailing.length === 0 ? match : match.slice(0, -trailing.length);
  try {
    const url = new URL(candidate);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return `${url.toString()}${trailing}`;
  } catch {
    return "[REDACTED_URL]";
  }
}

/** Takes the usual spellings of a credential out of an error or log text. */
export function redactCredentials(value: string): string {
  return value
    .replace(/\bhttps?:\/\/[^\s<>"']+/giu, redactUrl)
    .replace(/\b(Bearer|Basic)\s+[^\s,;]+/giu, "$1 [REDACTED]")
    .replace(
      /(["'][\w-]*(?:access[_-]?token|api[_-]?key|authorization|credential|password|secret|token)["']\s*:\s*["'])[^"']*(["'])/giu,
      "$1[REDACTED]$2",
    )
    .replace(
      /((?<![\w-])[\w-]*(?:access[_-]?token|api[_-]?key|authorization|credential|password|secret|token)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/giu,
      "$1[REDACTED]",
    )
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/gu, "[REDACTED]");
}

const PRIVATE_KEY = /-----BEGIN [^-\n]+-----[\s\S]*?(?:-----END [^-\n]+-----|$)/gu;
const URL_USER_INFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/giu;
const COOKIE = /\b((?:set-)?cookie["']?\s*[:=]\s*)[^\r\n]+/giu;
const ENVIRONMENT_VALUE = /\b([A-Z][A-Z0-9_]{2,}=)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gu;
const JSON_WEB_TOKEN = /\beyJ[\w-]{8,}(?:\.[\w-]*){1,4}/gu;
const TOKEN_PREFIX =
  /\b(?:gh[a-z]_|github_pat_|glpat-|xox[a-z]-|npm_|hf_|AKIA|ASIA|AIza|ya29\.|tskey-|xai-|gsk_)[\w.-]{8,}/gu;
const LONG_WORD = /[\w-]{40,}/gu;
// The last part holds letters only, unlike the version in a path such as `effect@4.2.0`.
const EMAIL = /[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/gu;
// Windows account names can hold spaces, but only a following separator tells where one ends.
const HOME_FOLDER =
  /(?:\b[a-z]:)?(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)(?:[^\\/:*?"<>|\r\n]{1,64}(?=[\\/])|[^\\/\s:*?"'<>|,;)]+)|\/home\/[^\\/\s:*?"'<>|,;)]+|\/root(?=[/\s:"',;)]|$)/giu;

/**
 * `value` as it may leave this computer: without credentials, environment values, e-mail
 * addresses and the name in the home folder's path.
 */
export function redactForSharing(value: string, homeFolders: ReadonlyArray<string> = []): string {
  let text = value.replace(PRIVATE_KEY, "[REDACTED]");
  for (const home of homeFolders) {
    if (home.length < 3) continue;
    text = text.replaceAll(home, "~").replaceAll(home.replaceAll("\\", "\\\\"), "~");
  }
  return redactCredentials(
    text.replace(COOKIE, "$1[REDACTED]").replace(ENVIRONMENT_VALUE, "$1[REDACTED]"),
  )
    .replace(URL_USER_INFO, "$1[REDACTED]@")
    .replace(JSON_WEB_TOKEN, "[REDACTED]")
    .replace(TOKEN_PREFIX, "[REDACTED]")
    .replace(EMAIL, "[e-mail]")
    .replace(HOME_FOLDER, "~")
    .replace(LONG_WORD, (word) => (/\d/u.test(word) && /[a-z]/iu.test(word) ? "[REDACTED]" : word));
}

const ERROR_LINE_LIMIT = 300;
const ERROR_LINES = 12;
const STACK_LINE = /^\s*(?:at\s|\[?cause\]?:|caused by:)/iu;
const QUOTED_TEXT = /(["'`])(?:(?!\1)[^\\]|\\.){40,}\1/gsu;
const LONG_JSON = /[{[]\s*["'][\s\S]{40,}[}\]]/gu;

/**
 * An error as its first line and its stack, redacted. The other lines, long quoted sentences and
 * JSON are left out: that is where errors repeat a message or a file.
 */
export function errorForSharing(value: string, homeFolders?: ReadonlyArray<string>): string {
  const [first = "", ...rest] = value
    .trim()
    .replace(LONG_JSON, "[left out]")
    .replace(QUOTED_TEXT, (quoted, mark: string) =>
      /\s/u.test(quoted) ? `${mark}[left out]${mark}` : quoted,
    )
    .split(/\r?\n/u);
  return redactForSharing(
    [first, ...rest.filter((line) => STACK_LINE.test(line)).slice(0, ERROR_LINES)].join("\n"),
    homeFolders,
  )
    .split("\n")
    .map((line) => (line.length > ERROR_LINE_LIMIT ? `${line.slice(0, ERROR_LINE_LIMIT)}…` : line))
    .join("\n");
}
