import { DecisionCommandRefusal } from "@concordia/contracts";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import * as Schema from "effect/Schema";

/**
 * Reads the commands a question card may run. Nothing here goes to a shell: the text becomes
 * arguments, and everything a shell would give a meaning of its own is refused, not guessed at.
 */

type Refusal = DecisionCommandRefusal;

export type DecisionCommandOption = readonly [flag: string, value?: string];

export type DecisionCommand =
  | {
      readonly program: "rg";
      readonly options: ReadonlyArray<DecisionCommandOption>;
      readonly pattern: string | null;
      readonly paths: ReadonlyArray<string>;
    }
  | {
      readonly program: "git";
      readonly subcommand: "log" | "show" | "diff";
      readonly options: ReadonlyArray<DecisionCommandOption>;
      readonly revisions: ReadonlyArray<string>;
      readonly paths: ReadonlyArray<string>;
    };

export type ParsedDecisionCommand =
  | { readonly ok: true; readonly command: DecisionCommand }
  | { readonly ok: false; readonly refusal: Refusal };

class RefusedError extends Schema.TaggedError<RefusedError>()(
  "RefusedError",
  DecisionCommandRefusal.fields,
) {}

const isRefusedError = Schema.is(RefusedError);

const refused = (reason: Refusal["reason"], detail?: string) =>
  new RefusedError({ reason, ...(detail === undefined ? {} : { detail }) });

// Every character the card shows as an escape: running one would run something not visible.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/u;
const SHELL_CHARACTERS = new Set("|&;<>()`$*?[]\\");

/** Splits a command the way POSIX quoting does, for the part of it every shell agrees on. */
function splitWords(text: string): string[] {
  if (HIDDEN.test(text)) throw refused("hiddenCharacter");
  const words: string[] = [];
  let word: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (character === " ") {
      if (word !== null) words.push(word);
      word = null;
    } else if (character === "'") {
      const end = text.indexOf("'", index + 1);
      if (end < 0) throw refused("quote");
      word = (word ?? "") + text.slice(index + 1, end);
      index = end;
    } else if (character === '"') {
      word ??= "";
      for (index += 1; text[index] !== '"'; index += 1) {
        const inner = text[index];
        if (inner === undefined) throw refused("quote");
        const next = text[index + 1] ?? "";
        if (inner === "`") throw refused("shellSyntax", inner);
        if (inner === "$" && /[\w{(@*#?$!-]/.test(next)) throw refused("shellSyntax", inner);
        if (inner === "%" && /^%\w+%/.test(text.slice(index))) {
          throw refused("shellSyntax", inner);
        }
        if (inner === "\\" && /["\\$`]/.test(next)) index += 1;
        word += text[index];
      }
    } else {
      const startsWord = word === null;
      const isReferenceBrace = character === "{" && /[@^]$/.test(word ?? "");
      if (
        SHELL_CHARACTERS.has(character) ||
        (character === "{" && !isReferenceBrace) ||
        (startsWord && (character === "~" || character === "#")) ||
        (character === "%" && /^%\w+%/.test(text.slice(index)))
      ) {
        throw refused("shellSyntax", character);
      }
      word = (word ?? "") + character;
    }
  }
  if (word !== null) words.push(word);
  return words;
}

/** File and folder names, with `*`, that hold credentials. Matched without case, at any depth. */
export const SECRET_NAMES = [
  ".git",
  ".env*",
  "*.env",
  "*.env.*",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.p8",
  "*.jks",
  "*.keystore",
  "*.ppk",
  "*.kdbx",
  "*.tfstate",
  "*.tfstate.*",
  "*.tfvars",
  "id_rsa*",
  "id_dsa*",
  "id_ecdsa*",
  "id_ed25519*",
  ".npmrc",
  ".yarnrc",
  ".yarnrc.yml",
  ".pypirc",
  ".netrc",
  "_netrc",
  ".pgpass",
  ".my.cnf",
  ".htpasswd",
  ".dockercfg",
  ".dockerconfigjson",
  ".git-credentials",
  ".vault-token",
  ".credentials.json",
  "credentials",
  "credentials.*",
  "auth.json",
  "service-account*.json",
  "secret",
  "secret.*",
  "secrets",
  "secrets.*",
  "*secrets.json",
  "*secrets.toml",
  "*secrets.yaml",
  "*secrets.yml",
  "*.secret",
  "*.secrets",
  "token.json",
  "*firebase-adminsdk*.json",
  "kubeconfig",
  "*.kubeconfig",
  ".ssh",
  ".aws",
  ".azure",
  ".gnupg",
  ".kube",
  ".docker",
  ".gcloud",
  ".concordia",
] as const;

const SECRET_PATTERNS = SECRET_NAMES.map(
  (name) =>
    new RegExp(`^${name.replace(/[.+^$()|[\]{}\\]/g, "\\$&").replaceAll("*", ".*")}$`, "isu"),
);

export function isSecretPath(path: string): boolean {
  return path
    .split(/[\\/]/)
    .some((name) => SECRET_PATTERNS.some((pattern) => pattern.test(name.normalize("NFC"))));
}

/**
 * A path below the chat's folder, with `/` between names and no `..`. Only its text is checked:
 * the server still resolves it on disk.
 */
function readPath(raw: string): string {
  const names = raw.split(/[\\/]/);
  const kept: string[] = [];
  for (const name of names) {
    if (name === ".." && kept.pop() === undefined) throw refused("path", raw);
    // Windows opens `name.`, `name ` and `NAME~1` as other files than their text names.
    if (!/^\.{0,2}$/.test(name) && /[. ]$|~\d/.test(name)) throw refused("path", raw);
    if (name !== "" && name !== "." && name !== "..") kept.push(name);
  }
  if (names.some((name) => /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name))) {
    throw refused("path", raw);
  }
  if (raw === "" || /^[\\/~-]|:/.test(raw)) throw refused("path", raw);
  if (isSecretPath(raw)) throw refused("secret", raw);
  return kept.join("/") || ".";
}

type FlagKind = "none" | "count" | "text" | "type" | "glob";

function readValue(flag: string, kind: FlagKind, value: string | undefined): string {
  if (
    value === undefined ||
    value === "" ||
    (kind === "count" && !/^\d{1,4}$/.test(value)) ||
    (kind === "type" && !/^[\w+-]+$/.test(value))
  ) {
    throw refused("flagValue", flag);
  }
  return value;
}

/** Reads short flags (joined ones too) and exact long flags. Any other flag is refused. */
function readArguments(words: ReadonlyArray<string>, flags: Readonly<Record<string, FlagKind>>) {
  const options: DecisionCommandOption[] = [];
  const positional: string[] = [];
  let afterSeparator: string[] | null = null;
  const kindOf = (flag: string) => (Object.hasOwn(flags, flag) ? flags[flag] : undefined);
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    if (afterSeparator !== null) {
      afterSeparator.push(word);
    } else if (word === "--") {
      afterSeparator = [];
    } else if (word.startsWith("--")) {
      const equals = word.indexOf("=");
      const flag = equals < 0 ? word : word.slice(0, equals);
      const kind = kindOf(flag);
      if (kind === undefined || (kind === "none" && equals >= 0)) throw refused("flag", flag);
      options.push(
        kind === "none"
          ? [flag]
          : [
              flag,
              readValue(flag, kind, equals < 0 ? words[(index += 1)] : word.slice(equals + 1)),
            ],
      );
    } else if (word.startsWith("-")) {
      if (word === "-") throw refused("flag", word);
      for (let at = 1; at < word.length; at += 1) {
        const flag = `-${word[at]}`;
        const kind = kindOf(flag);
        if (kind === undefined) throw refused("flag", flag);
        if (kind === "none") {
          options.push([flag]);
          continue;
        }
        const attached = word.slice(at + 1);
        options.push([
          flag,
          readValue(flag, kind, attached === "" ? words[(index += 1)] : attached),
        ]);
        break;
      }
    } else {
      positional.push(word);
    }
  }
  return { options, positional, afterSeparator };
}

const RG_FLAGS = {
  "-n": "none",
  "-i": "none",
  "-w": "none",
  "-F": "none",
  "-l": "none",
  "-c": "none",
  "-A": "count",
  "-B": "count",
  "-C": "count",
  "-g": "glob",
  "-t": "type",
  "-e": "text",
} as const satisfies Record<string, FlagKind>;

const GIT_OUTPUT_FLAGS = { "-p": "none", "--stat": "none", "--name-only": "none" } as const;
const GIT_FLAGS = {
  log: {
    ...GIT_OUTPUT_FLAGS,
    "--oneline": "none",
    "-n": "count",
    "--since": "text",
    "--until": "text",
  },
  show: { ...GIT_OUTPUT_FLAGS, "--oneline": "none" },
  diff: GIT_OUTPUT_FLAGS,
} as const satisfies Record<string, Record<string, FlagKind>>;

function readRipgrep(words: ReadonlyArray<string>): DecisionCommand {
  const { options, positional, afterSeparator } = readArguments(words, RG_FLAGS);
  const rest = [...positional, ...(afterSeparator ?? [])];
  const pattern = options.some(([flag]) => flag === "-e") ? null : rest.shift();
  if (pattern === undefined || pattern === "") throw refused("pattern");
  return { program: "rg", options, pattern, paths: rest.map(readPath) };
}

const REVISION = /^[\w./@^~{}+#-]+$/;

function readRevision(raw: string, allowsPath: boolean): string {
  const colon = raw.indexOf(":");
  const revision = colon < 0 ? raw : raw.slice(0, colon);
  if (!REVISION.test(revision) || (colon >= 0 && !allowsPath)) throw refused("revision", raw);
  return colon < 0 ? raw : `${revision}:${readPath(raw.slice(colon + 1))}`;
}

function readGit(words: ReadonlyArray<string>): DecisionCommand {
  const [subcommand, ...rest] = words;
  if (subcommand !== "log" && subcommand !== "show" && subcommand !== "diff") {
    throw refused("program", subcommand === undefined ? "git" : `git ${subcommand}`);
  }
  const { options, positional, afterSeparator } = readArguments(rest, GIT_FLAGS[subcommand]);
  const revisions = positional.map((word) => readRevision(word, subcommand === "show"));
  // Git takes no paths beside `commit:file`, so nothing would keep secret files out of the rest.
  const file = positional.find((word) => word.includes(":"));
  if (file !== undefined && (revisions.length > 1 || afterSeparator !== null)) {
    throw refused("revision", file);
  }
  if (subcommand === "diff") {
    // Fewer than two commits compares files on disk, which can start a program Git's config names.
    const [first = "", second] = revisions;
    const range = /^(.+?)\.{2,3}([^.].*)$/.test(first);
    if (revisions.length > 2 || range === (second !== undefined) || second?.includes("..")) {
      throw refused("twoCommits");
    }
  }
  return {
    program: "git",
    subcommand,
    options,
    revisions,
    paths: (afterSeparator ?? []).map(readPath),
  };
}

/** Names one exact text of a command. The agent writes that text, so the name must not collide. */
export const decisionCommandVersion = (text: string) => bytesToHex(sha256(utf8ToBytes(text)));

export function parseDecisionCommand(text: string): ParsedDecisionCommand {
  try {
    const [program, ...words] = splitWords(text.trim());
    if (program === "rg") return { ok: true, command: readRipgrep(words) };
    if (program === "git") return { ok: true, command: readGit(words) };
    throw refused("program", program ?? "");
  } catch (error) {
    if (isRefusedError(error)) {
      const { reason, detail } = error;
      return { ok: false, refusal: { reason, ...(detail === undefined ? {} : { detail }) } };
    }
    throw error;
  }
}
