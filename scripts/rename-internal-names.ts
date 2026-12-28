#!/usr/bin/env node
// Gives the code Concordia's names where it still has T3 Code's: packages, types, file names,
// comments and internal keys. It works on whatever commit is checked out, and a second run
// changes nothing. `--list` shows every T3 name that is left, and why. Old names that were saved
// are read through packages/contracts/src/legacyNames.ts.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import ts from "typescript-legacy";

class RenameError extends Schema.TaggedError<RenameError>()("RenameError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** A T3 name in any spelling, but not `Int32`, `Float32` or letters inside a longer word. */
const ANY_NAME =
  /(?:(?<![A-Za-z0-9+=])|(?<=\\[nrt]))_*[tT]3(?!2|[0-9]|Blbk)|(?<=[a-z0-9])T3(?=[A-Z][a-z]|[^A-Za-z0-9]|$)|(?<=_)T3(?=_)/g;

// Files that are not ours to reword: recordings, licenses, upstream's marks, and what is about
// T3 Code itself. Their package names and shared identifiers still follow the rest of the code.
const ABOUT_T3_CODE =
  /(?:^|\/)(?:t3CodeImport(?:\/|\.)|T3CodeImport\.|[tT]3CodeHome\.)|^scripts\/metrics\/compare\/|^docs\/(?:user\/|status)|^README\.md$|^infra\/|^evals\/|^\.github\/|^native\//;
const NEVER_TOUCHED =
  /^(?:LICENSE|TRADEMARK\.md|third-party-licenses|pnpm-lock\.yaml|patches\/)|^packages\/contracts\/src\/legacyNames\.ts$|^scripts\/rename-internal-names\.ts$|\/i18n\/translations\/|\.(?:lock|ndjson|svg|patch|txt|sql)$|_generated\/|^\.macroscope\/ignore\.md$/;
const RECORDED = /(?:^|\/)(?:fixtures|testFixtures|results)\/.*(?<!\.(?:[cm]?[jt]s|[jt]sx))$/;
const TEXT =
  /\.(?:[cm]?[jt]sx?|jsonc?|md|mdc|ya?ml|css|html|sh|ps1|py|toml|qml|rs|graphql|h|c|zig|swift|nsh)$|(?:^|\/)\.(?:gitignore|gitattributes|vercelignore)$/;
const PARSED = /\.[cm]?[jt]sx?$/;

/** Identifiers that are about T3 Code, or are fields, variables and symbols that others read. */
const KEPT_IDENTIFIER =
  /T3CodeImport|t3CodeImport|^t3CodeHome$|T3CodeHome|^T3_CODE_SECRET$|^inT3Code$|^T3CodeSection$|^t3Code(?:Checkpoint|Refs|Worktrees|Scratch)|^T3_CODE_CHECKPOINT_REFS_PREFIX$|^t3codeRemote$|^t3Code$|^isT3Storage$|^allT3$|^t3CodeRange$|^t3_code_import$|^T3_SERVICE_LAUNCHER_CONTEXT$|T3_SERVER_ENTRY_PATH$|T3_(?:TASK_)?CACHE_|^t3_write_pty$|^t3(?:McpApp|CompactedFrom)$|^t3code$/;

interface Kept {
  readonly reason: string;
  readonly text?: RegExp;
  readonly file?: RegExp;
}

/** Every T3 name that stays. A name is kept when it lies inside a match of `text`, or in `file`. */
const KEPT: ReadonlyArray<Kept> = [
  {
    reason: "license, copyright, trademark and credit",
    file: /^(?:LICENSE|TRADEMARK\.md|README\.md|third-party-licenses)|(?:^|\/)third-party-licenses/i,
    text: /T3 Tools(?:, Inc\.)?|(?:unofficial )?fork (?:based on|of) (?:the )?T3 Code(?: source code)?|T3 Code artwork|\bT3 Chat\b|\bt3chat\b|as T3's llm-math/g,
  },
  {
    reason: "link to upstream, or a repository used as sample data",
    text: /(?:[\w.-]+[@:/])*(?:pingdotgg|t3tools|T3Tools|octocat|julius|someone|t3dotgg)\/[tT]3[\w./#-]*|t3dotgg|\bt3\.(?:codes|chat|gg|tools)\b|github\.com[:/]t3\/[\w./-]*|fork\/t3-words|pierre-words[\w.-]*|0\.2\.2-t3\.\w+|pingdotgg\/audio\.cpp|`?T3 release`?|t3-2026[\d.]*/g,
  },
  {
    reason: "the import from T3 Code, and its folder",
    file: /(?:^|\/)(?:t3CodeImport(?:\/|\.)|T3CodeImport\.|T3CodeHome\.)/,
    text: /\w*[tT]3CodeImport\w*|\bt3_code_import\b|\.?t3-code-import[\w-]*|\bT3CODE_HOME\b|\b(?:in|un)?T3CodeSection\b|\bt3CodeHome\b|\bT3CodeHome\b|"T3 Code"(?=>)|(?:from|has|no|by|of|to|in|that|with|when|whether|belongs to|worktree with|than) T3 Code(?:'s)?(?= (?:data|desktop|app|on|once|stays|is|keep|has|have|used|created|will|can|or)\b| *[.,;`"*?)\n]|$)|T3 Code(?:'s)? (?:data|desktop app|app on|worktrees?|database|folders?|own refs|own app settings|keeps?|kept|one keeps|has|may|derives|stays|whose|still|is open|is newer|is writing)\b|brought over from T3 Code|\bimport(?:ed)? from T3 Code\b|T3-Code\.AppImage|\bt3Code\b|\/\.t3\b|migrate copy chats projects settings t3code/g,
  },
  {
    reason: "a comparison with T3 Code",
    file: /^scripts\/metrics\/compare\/|^docs\/(?:user\/|status)/,
  },
  {
    reason: "a name of Concordia's that was saved or shared before, still read",
    file: /^packages\/contracts\/src\/legacyNames\.ts$/,
    text: /mcp__t3[-_]?(?:code)?(?:_direct|-direct)?(?:__\w*)?|\bt3-code(?:-direct)?\.t3_\w+|\bt3-(?:chat|grove|ocean|ember|iris)\b(?:-dark)?|\bt3-(?:citation|context|thread)(?![\w-])|\(\?:concordia\|t3\)[\w-]*|\(\?:CONCORDIA\|T3\)\w*|\(concordia\|t3\)|\(\?:Concordia\|T3 Code\)|\|T3 Code\)|\bT3_SERVICE_LAUNCHER_CONTEXT\b|\bCONCORDIA_DEV_REMOTE_T3_SERVER_ENTRY_PATH\b|\.?t3-(?:complete|rule-copies|submodules-pending|runtime-modes)\b[\w.]*|t3code-certificate-approvals\.json|\.t3code\b(?!-)[\w/.]*|\bt3\.json\b|\bt3-merge-base\b|"T3_"|\bT3_(?:PROJECT_ROOT|WORKTREE_PATH|TASK_ROOT|BRANCH|BASE)\w*|T3 Code \(background compaction\)|\bT3(?=: Concordia\b)|\bt3code\/moved\/|["'`]t3code[-/]pr-[^"'`]*|t3code\/v\d*|\bt3_context\b|\["t3"\]|\bt3-dev\b(?!-)|--filter @t3tools\/web typecheck|\bt3[-/]fix-login\b|\(\?:concordia\|t3code\)|t3\[-_ \]\??code|t3\[-_\]code|t3-code\|t3_code\|t3code|t3\.widget\.set|\bisLegacyT3ChatDark\b|\^t3\(\?:code\)\?|"t3code",|`t3(?:code)?\/`|"t3(?:code)?\/"|\|t3code\)|mount_\(\?:Concor\|T3-\)|`T3-Code`|`concordia` came before|as a pattern: `t3`|\|t3\)`|\bt3code(?=\(\?:\[-\/\])|editor_\(\?:concordia\|t3_\?code\)|\bt3_(?=[^\w]*\))/g,
  },
  {
    reason:
      "sent to other programs, which go by it: Codex and other agents, provider sign-in, OAuth",
    text: /\bt3-code(?![a-z])[\w-]*|\bt3_code(?:_direct|_)?\b(?!_import)|\bt3code_(?:desktop|no_provider)\b[\w/.]*|"T3 Code"|"T3 Code\/|\(T3 Code; |\bmsg_t3_\w*|\bt3-(?:prompt-)?(?=\$\{next(?:Prompt|Request)Id)|\^t3-\(\?:prompt-\)|\bt3u-|t3code\/child-rules|urn:t3:[\w:-]*|T3 Code for GitHub|T3 Code\/\d/g,
  },
  {
    reason: "read by a model, so changing it needs the paid evals",
    file: /^evals\//,
    text: /\[T3 Code:[^\]]*\]?|T3 Code's tools|T3 Code page|\bt3-(?=\$\{generation\})|ref=t3-|\\\[T3 Code: the agent in T3 thread|(?<=")(?:Create|Start a|List|Read a|Send to a|Wait for a|Interrupt a|Update) T3 thread[^"]*|\bt3_(?:[a-z]+_)*(?:thread|theme|widget|queue|workflow|feedback|project|output|limits|read|list|start|set|send|wait)\w*/g,
  },
  {
    reason: "exchanged with an older or newer version of Concordia",
    text: /\.well-known\/t3\b[\w/-]*|\bx-t3(?:code)?-[\w-]*|\b[tT]3-(?:[mM]ode-[lL]imit|[lL]ink-(?:[eE]xpires-[aA]t|[lL]abel)|[sS]ender-[tT]hread|question-cursor|tool-exposure|launcher|connect)\b|\b(?:isT3Storage|allT3|t3CodeRange)\b|"unknown-t3"|\bnot_a_t3_environment\b|\bt3_workspace_missing\b|_t3\/(?:session-mode|empty)|\bt3\/notifications\/[\w-]*|\bt3(?:McpApp|CompactedFrom)\b|\bt3-(?:contain-scroll|fullscreen|theme|color-scheme|mcp-app-document)(?![\w-])|\bt3-app-(?=\$)|\bt3code-(?=\$\{userKey\}|1000)|\bt3-(?=\$\{(?:userKey|hash)\})|\bt3-desktop-(?:bootstrap|readiness)(?=:)|__t3DesktopPreviewRecordingCapture|application\/x-t3[\w+-]*|data-t3-context-fragment|x-t3-context-fragment[\w+]*|\bt3code-peer(?:-link)?\b|refs\/t3code(?:\/handoff)?[^\s"'`]*|"t3"(?= as const|,? key|\]|;|, "disks"| \| "(?:disks|agent)")|(?:owner|credentialOwner|primarySource)(?::| ===) "t3"|"provider" \| "t3"|\? "t3" : undefined|\bt3:default\b|\?\.t3code\b|\.t3 !==|\bt3: MCP_APP\w*|Unable to connect to the T3 server|T3-Head-Moved-At|_t3_unknown|\$t3:jsonrpc:|\bt3\/file-preview\/[\w-]*|\{t3:\$|\bt3code:(?= )|x-t3code|__t3code\/channel/g,
  },
  {
    reason: "sign-in cookies: a new name would sign every browser out",
    text: /\bt3_(?:session|guest|dev_session)(?:_[\w$]*)?/g,
  },
  {
    reason:
      "a browser database or profile, which cannot be renamed without moving logins and cookies",
    text: /t3code:(?:connection-runtime|cloud-auth|project-favicons)\b|t3-acp-registry-icons-v1|(?:persist:)?t3code-preview-[\w-]*/g,
  },
  {
    reason: "names in traces and metrics that dashboards go by",
    text: /["'`]t3code-(?:server|web|desktop)["'`]|"t3-(?:web|server)"|\bt3_[a-z_]*(?:_total|_bytes|_duration|_wait|_utilization|_max|_percent|_count)\b|["'`]t3code\.(?:desktop|server|client|release)[\w.]*|["'`]t3\.(?:trace|client)\.[\w.]*|"t3_child"/g,
  },
  {
    reason: "a helper program or system name that installed copies are found by",
    file: /^native\//,
    text: /\bt3-(?:resource-monitor|apple-speech|browser-secret|kde-snap-shot|hyprland-snap-shot|snap-shot|chrome-headless-shell)\b[\w.-]*|X-T3Code-Capture-Helper|[/.]?com[/.]t3tools[\w./]*|\.?t3code-wsl[\w.-]*|t3code-(?:backend-recovery|provider-updates)|\bt3-(?=\$\{input\.backend\})|\bt3-write-|\bt3_write_pty\b|app-t3code-agents\.slice|run-t3\.(?:sh|next)/g,
  },
  {
    reason: "what T3 Code, or a chat brought over from it, has in the user's Git repository",
    text: /refs\/t3(?:\/[^\s"'`]*|\b)|\bT3_CODE_CHECKPOINT_REFS_PREFIX\b|\bt3Code(?:Checkpoint|Refs|Worktrees|Scratch)\w*|\bt3codeRemote\b|t3-checkpoint-indexes|\bt3 checkpoint\b/g,
  },
  {
    reason: "upstream's cloud resources and its GitHub reports",
    file: /^infra\/|^\.github\//,
  },
  {
    reason: "a recording, or a file that is generated from one",
    file: /(?:^|\/)(?:fixtures|testFixtures|results)\/|\.(?:lock|ndjson|svg|patch|txt|sql|yaml)$|^patches\/|_generated\/|^\.macroscope\//,
  },
  {
    reason: "text for people, already Concordia's; the name only appears where it is about T3 Code",
    file: /\/i18n\/translations\//,
  },
  {
    reason: "sample data in tests and scripts",
    file: /\.(?:test|story|e2e|testkit|integration)\.[jt]sx?$|(?:^|\/)(?:test|testkit|testing|stories|benchmarks|scenarios|replays|scripts)\/|TestHarness\.ts$|threadRowPreviewThreads\.ts$|\/provider-testing\/|CodexFakeClient\.ts$/,
  },
];

const LINT_RULE = /\bt3code\/(?=(?:max|namespace|no|prefer|require)-[a-z-]+)(?!no-?\d)/g;

type Rule = readonly [pattern: RegExp, replacement: string];

/** Package names. They apply in every file but recordings. */
const PACKAGE_RULES: ReadonlyArray<Rule> = [
  [/@t3tools(?=[/"'`\\\])*]|$)/g, "@concordia"],
  [/oxlint-plugin-t3code/g, "oxlint-plugin-concordia"],
  [LINT_RULE, "concordia/"],
  [/\bt3code(?=\\?\((?:max|namespace|no|prefer|require)-)/g, "concordia"],
  [/(?<=--filter[ =]['"]?!?)t3(?=['"\s]|$)/gm, "concordia"],
  [/(?<=")t3(?=#)/g, "concordia"],
  // Lint derives an Effect service's key from its package and file.
  [/(?<=\(\)\(\s*["'`])t3\/(?=[a-z])/g, "concordia/"],
];

/** The one package that is called just `t3`, where a plain "t3" means it. */
const SERVER_PACKAGE_RULES: Readonly<Record<string, ReadonlyArray<Rule>>> = {
  "apps/server/package.json": [[/(?<="name": ")t3(?=")/g, "concordia"]],
  ".github/scripts/ci-changes.cjs": [
    [/"t3"/g, '"concordia"'],
    [/(?<=\{ )t3(?=:)/g, "concordia"],
  ],
  ".github/workflows/ci.yml": [
    [/`t3`(?= \(apps\/server\))/g, "`concordia`"],
    [/dist-exe\/t3\b/g, "dist-exe/concordia"],
  ],
  "scripts/check-changed.ts": [[/includes\("t3"\)/g, 'includes("concordia")']],
  "oxlint-plugin-concordia/index.ts": [[/(?<=name: ")t3code(?=")/g, "concordia"]],
  "oxlint-plugin-concordia/test/utils.ts": [[/(?<=name: ")t3code(?=")/g, "concordia"]],
};

/** Names inside strings, templates, styles and configuration. */
const STRING_RULES: ReadonlyArray<Rule> = [
  // Browser storage. apps/web/index.html moves what is stored under the old names.
  [/(?<=["'`])t3(?:code)?:(?=[a-z])/g, "concordia:"],
  [/(?<=["'`])t3code\.(?=[a-z])/g, "concordia."],
  [/(?<=["'`])t3\.(?=(?:pullRequests|issues|backgroundActivity)\.)/g, "concordia."],
  // Events inside the Pi adapter.
  [/(?<=["'`])t3\.(?=[a-z]+_|["'`])/g, "concordia."],
  // Effect service keys: `t3/<folder>/<service>`, which lint derives from the package name.
  [
    /(?<=["'`])t3\/(?=(?:[a-zA-Z0-9-]+\/)+[A-Za-z]*[A-Z]\w*|[A-Z]\w+|[a-z]+[A-Z]\w*|vcs\/|mcp\/)/g,
    "concordia/",
  ],
  [/(?<=["'`])t3\/(?=area\/|server\/|contracts\/|keybindings["'`])/g, "concordia/"],
  [/--t3(?:code)?-/g, "--concordia-"],
  [/\bdata-t3(?:code)?-/g, "data-concordia-"],
  [/(?<![\w/@.:-])t3(?:code)?-(?=[a-z$<(])/g, "concordia-"],
  [/(?<=(?:^|[^\w/])\.)t3(?:code)?-(?=[a-zA-Z$])/g, "concordia-"],
  [/(?<=\$\{[^}]*\}\.)t3-/g, "concordia-"],
  [/(?<=\/tmp\/)t3(?:code)?-(?=[a-z$])/g, "concordia-"],
  [/(?<=pi-|acp-server-|tmp_objdir-)t3(?:code)?-/g, "concordia-"],
  [/(?<=cache\/)t3code(?=\/)/g, "concordia"],
  [/(?<=\/tmp_)t3code_/g, "concordia_"],
  [/\bt3_(?=(?:codepage|exit|fetch|runtime_ready|capture_)\b|capture_)/g, "concordia_"],
  [/(?<=["'`])t3_(?=\$\{)/g, "concordia_"],
  [/\[t3code\]/g, "[concordia]"],
  [/__t3code(?=[A-Z])/g, "__concordia"],
  [/__t3(?=[A-Z-])/g, "__concordia"],
  [/__t3_?(?=[a-z])/g, "__concordia_"],
  [/__T3_/g, "__CONCORDIA_"],
  [/\bT3-INSIGHT\b/g, "CONCORDIA-INSIGHT"],
  [/(?<=-Namespace |\[)T3(?= |\.Env)/g, "Concordia"],
  [/(?<=")# T3 Code(?= [tW])/g, "# Concordia"],
  [/\bt3PostMessage\b/g, "concordiaPostMessage"],
  [/\bt3dev\b/g, "concordiaDev"],
  [
    /(?:\b|(?<=\\n))t3(?=(?:McpExtension|SuggestionGuard|Compaction|AppWasRunning)\b)/g,
    "concordia",
  ],
  [/\bT3(?=ProcessEnvironment\b|StrRep\b)/g, "Concordia"],
  [/(?<=muted )T3(?= blue)/g, "Concordia"],
  [/(?<=example\.invalid\/)t3-/g, "concordia-"],
  [/\bt3code(?=-devcontainer:)/g, "concordia"],
  [/not-a-t3-server/g, "not-a-concordia-server"],
  [/(?<=:\/\/)t3-page(?=\.localhost)/g, "concordia-page"],
  [/(?<=\/@)t3code(?=\/desktop-frontend)/g, "concordia"],
  [/(?<=\.codex-)t3(?=\/)/g, "concordia"],
  // The scenario fixture and its module.
  [/(?<=\.\/)t3(?=\.ts\b)/g, "concordia"],
  [/(?<=[`( ])t3\.(?=(?:open|project|thread|reply|trackProject)\b)/g, "concordia."],
  [/\bt3-sqlite-state\b/g, "concordia-sqlite-state"],
];

/** Shell variables of the script that starts a server over SSH. */
const SSH_RULES: ReadonlyArray<Rule> = [
  // `CONCORDIA_RELEASE_BASE_URL` is the user's own variable; the script's copy must not change it.
  [/\bT3_RELEASE_BASE_URL/g, "CONCORDIA_RUNNER_RELEASE_BASE_URL"],
  [/\bT3_(?=[A-Z])/g, "CONCORDIA_"],
  [/(?<=")t3_(?=[a-z])/g, "concordia_"],
];

const COMMENT_RULES: ReadonlyArray<Rule> = [
  [/\bT3 Code\b/g, "Concordia"],
  [/\bT3(?=$|[\s.,;:!?)`']|-[a-z]|\/)/g, "Concordia"],
  [/`t3(?=[ `])/g, "`concordia"],
  [/(?<=\s)t3(?:code)?(?=["\s])/g, "concordia"],
];

const IDENTIFIER_RULES: ReadonlyArray<Rule> = [
  [/^T3_RELEASE_BASE_URL/, "CONCORDIA_RUNNER_RELEASE_BASE_URL"],
  [/^t3dev$/, "concordiaDev"],
  [/T3_?CODE_/g, "CONCORDIA_"],
  [/T3_/g, "CONCORDIA_"],
  [/T3Code(?=[A-Z_]|$)/g, "Concordia"],
  [/T3(?=[A-Z]|$|s)/g, "Concordia"],
  [/^(_*)t3[cC]ode(?=[A-Z_]|$)/, "$1concordia"],
  [/^(_*)t3(?=[A-Z_]|$)/, "$1concordia"],
];

const renameIdentifier = (name: string): string =>
  KEPT_IDENTIFIER.test(name)
    ? name
    : IDENTIFIER_RULES.reduce((text, [from, to]) => text.replace(from, to), name);

/** `t3McpTool.ts` is `concordiaMcpTool.ts`; a folder or file about T3 Code keeps its name. */
const renameFile = (file: string): string =>
  file
    .split("/")
    .map((part) =>
      /^(?:pierre-words|t3-code|[tT]3Code(?:Import|Home)\b)/.test(part)
        ? part
        : part
            .replace(/^oxlint-plugin-t3code$/, "oxlint-plugin-concordia")
            .replace(/^t3-(?=[a-z])/, "concordia-")
            .replace(/^t3(?=[A-Z]|\.ts$)/, "concordia")
            .replace(/T3Code(?=[A-Z])|T3(?=[A-Z])/, "Concordia"),
    )
    .join("/");

type Range = readonly [start: number, end: number];

const keptRanges = (text: string): ReadonlyArray<Range> =>
  KEPT.flatMap(({ text: pattern }) =>
    pattern === undefined
      ? []
      : Array.from(text.matchAll(pattern), (match): Range => [
          match.index,
          match.index + match[0].length,
        ]),
  );

/** Applies rules to every match that no KEPT text covers, also one that goes on in `after`. */
const applyRules = (text: string, rules: ReadonlyArray<Rule>, after = ""): string =>
  rules.reduce((current, [pattern, replacement]) => {
    if (current.search(pattern) < 0) return current;
    const kept = keptRanges(current + after);
    return current.replace(pattern, (match, ...rest: ReadonlyArray<unknown>) => {
      const offset = rest.find((value) => typeof value === "number") ?? 0;
      return kept.some(([start, end]) => start <= offset && offset < end) ? match : replacement;
    });
  }, text);

const NAME_LIKE = /[A-Za-z_$][\w$]*/g;

interface Source {
  readonly file: string;
  readonly text: string;
}

interface Piece {
  readonly kind: "identifier" | "literal";
  readonly start: number;
  readonly end: number;
}

/** Identifiers and literals of a script, in order. What lies between them is syntax or a comment. */
const pieces = ({ file, text }: Source): ReadonlyArray<Piece> => {
  const kind = /\.[cm]?js$/.test(file)
    ? ts.ScriptKind.JSX
    : file.endsWith("x")
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind);
  const found: Array<Piece> = [];
  const visit = (node: ts.Node): void => {
    const literal =
      ts.isStringLiteralLike(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node);
    if (literal || ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      const start = ts.isJsxText(node) ? node.pos : node.getStart(source);
      if (node.end > start) {
        found.push({ kind: literal ? "literal" : "identifier", start, end: node.end });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found.toSorted((left, right) => left.start - right.start);
};

// Everywhere else a bare `t3` is a third turn or time, or a field that others read.
const BARE_NAME = /^scripts\/scenarios\/|^packages\/shared\/src\/otelEnvironment\.ts$/;

const nameOf = (text: string, { start, end }: Piece) => text.slice(start, end);

const isAbout = (file: string) => ABOUT_T3_CODE.test(file);
const isSsh = (file: string) => file.startsWith("packages/ssh/");

const wasRenamed = (text: string) => text.search(ANY_NAME) >= 0;

/** In a fixture only what is imported: the rest is a command that an agent once ran. */
const FIXTURE_RULES: ReadonlyArray<Rule> = [
  [/(?<=")@t3tools(?=\/)/g, "@concordia"],
  ...PACKAGE_RULES.slice(1),
];

const renamePackages = ({ file, text }: Source): string =>
  [
    ...(file.includes("/fixtures/") ? FIXTURE_RULES : PACKAGE_RULES),
    ...(SERVER_PACKAGE_RULES[renameFile(file)] ?? []),
  ].reduce((current, [from, to]) => current.replace(from, to), text);

/** Every identifier that the scripts lose, by its new name. A bare `t3` depends on its file. */
const collectIdentifiers = (sources: ReadonlyArray<Source>): ReadonlyMap<string, string> => {
  const renamed = new Map<string, string>();
  for (const source of sources) {
    for (const piece of pieces(source)) {
      if (piece.kind !== "identifier") continue;
      const name = nameOf(source.text, piece);
      const next = renameIdentifier(name);
      if (next !== name && !/^(?:t3|T3|t3code|t3Code|T3Code)$/.test(name)) renamed.set(name, next);
    }
  }
  return renamed;
};

const renameNamesIn = (
  text: string,
  identifiers: ReadonlyMap<string, string>,
  after: string,
): string => {
  if (!wasRenamed(text)) return text;
  const kept = keptRanges(text + after);
  return text.replace(NAME_LIKE, (name, offset: number) => {
    const next = identifiers.get(name);
    return next === undefined || kept.some(([start, end]) => start <= offset && offset < end)
      ? name
      : next;
  });
};

const renameFileNamesIn = (text: string, files: ReadonlyMap<string, string>): string =>
  text.replace(/[\w.-]*[tT]3[\w.-]*/g, (name) => files.get(name) ?? name);

const renameSource = (
  { file, text }: Source,
  identifiers: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
): string => {
  const about = isAbout(file);
  const outside = (part: string, comment: boolean, after = "") => {
    if (!wasRenamed(part)) return part;
    const named = renameNamesIn(renameFileNamesIn(part, files), identifiers, after);
    if (about) return named;
    const spelled = applyRules(named, [...(isSsh(file) ? SSH_RULES : []), ...STRING_RULES], after);
    return comment ? applyRules(spelled, COMMENT_RULES, after) : spelled;
  };
  if (!PARSED.test(file)) return outside(text, false);
  const parts = pieces({ file, text });
  const taken = new Set(
    parts.filter(({ kind }) => kind === "identifier").map((piece) => nameOf(text, piece)),
  );
  let at = 0;
  let output = "";
  for (const piece of parts) {
    if (piece.start < at) continue;
    output += outside(text.slice(at, piece.start), true);
    const part = nameOf(text, piece);
    // A script that is written out from a template has comments of its own.
    if (piece.kind === "literal") {
      // A template goes on after its first value, and what is kept can reach that far.
      const after = text.slice(piece.end, piece.end + 40);
      output += outside(part, false, after).replace(/^\s*\/\/.*$/gm, (line) => outside(line, true));
    } else {
      const next = part === "t3" && !BARE_NAME.test(file) ? part : renameIdentifier(part);
      // `t3` beside a `concordia` compares the two, or tests one against the other.
      const clash = next !== part && taken.has(next);
      output += clash || (about && identifiers.get(part) === undefined) ? part : next;
    }
    at = piece.end;
  }
  return output + outside(text.slice(at), true);
};

const run = Effect.fn("run")(function* (command: string, args: ReadonlyArray<string>) {
  const exitCode = yield* ChildProcess.make(command, args, {
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  }).pipe(
    Effect.flatMap((child) => child.exitCode),
    Effect.scoped,
  );
  if (exitCode !== 0) {
    return yield* new RenameError({
      detail: `${command} ${args[0] ?? ""} exited with ${exitCode}.`,
    });
  }
});

const listFiles = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const listed = yield* spawner.string(
    ChildProcess.make("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]),
  );
  const fs = yield* FileSystem.FileSystem;
  const files = listed.split("\0").filter((file) => file !== "");
  const present = yield* Effect.filter(files, (file) => fs.exists(file), { concurrency: 64 });
  return present.toSorted();
});

const readSources = Effect.fn("readSources")(function* (files: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.forEach(
    files,
    (file) => fs.readFileString(file).pipe(Effect.map((text): Source => ({ file, text }))),
    { concurrency: 64 },
  );
});

const rename = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* listFiles;
  const moves = files
    .map((file) => [file, renameFile(file)] as const)
    .filter(([file, next]) => file !== next && !NEVER_TOUCHED.test(file));
  const known = new Set(files);
  const clash = moves.find(([, next]) => known.has(next));
  if (clash) return yield* new RenameError({ detail: `${clash[1]} already exists.` });
  const fileNames = new Map(
    moves.flatMap(([file, next]) => {
      const [name, nextName] = [path.basename(file), path.basename(next)];
      const [stem, nextStem] = [name.replace(/\.\w+$/, ""), nextName.replace(/\.\w+$/, "")];
      // A bare `t3` is too short to be taken for the module of that name.
      return name === nextName || stem === "t3"
        ? []
        : [[name, nextName] as const, [stem, nextStem] as const];
    }),
  );

  const originals = yield* readSources(
    files.filter((file) => TEXT.test(file) && !NEVER_TOUCHED.test(file) && !RECORDED.test(file)),
  );
  const sources = originals.map((source) => ({ ...source, text: renamePackages(source) }));
  const named = sources.filter(({ text }) => wasRenamed(text));
  const identifiers = collectIdentifiers(named.filter(({ file }) => PARSED.test(file)));
  const results = new Map(
    named.map((source) => [source.file, renameSource(source, identifiers, fileNames)]),
  );

  const changed: Array<string> = [];
  for (const [index, { file, text }] of originals.entries()) {
    const next = results.get(file) ?? sources[index]?.text ?? text;
    if (next === text) continue;
    yield* fs.writeFileString(file, next);
    changed.push(renameFile(file));
  }
  for (const [file, next] of moves) {
    yield* fs.makeDirectory(path.dirname(next), { recursive: true });
    yield* fs.rename(file, next);
  }
  // Git keeps no folders, so one whose files all moved away is left with its install only.
  for (const folder of new Set(moves.map(([file]) => file.split("/")[0]!))) {
    if (renameFile(folder) !== folder) yield* fs.remove(folder, { recursive: true, force: true });
  }
  yield* Console.log(`Changed ${changed.length} files and moved ${moves.length}.`);
  if (changed.length === 0) return;

  // The lockfile names every workspace package, and the formatter needs the install.
  yield* run("pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);
  const formatted = changed.filter((file) =>
    /\.(?:[cm]?[jt]sx?|jsonc?|css|md|ya?ml|html|graphql)$/.test(file),
  );
  for (let at = 0; at < formatted.length; at += 500) {
    yield* run("node_modules/.bin/vp", ["fmt", ...formatted.slice(at, at + 500)]);
  }
  // The preview page is bundled into a string, short names and all.
  yield* run("node", ["scripts/generate-html-render.ts"]);
});

const list = Effect.gen(function* () {
  const files = yield* listFiles;
  const sources = yield* readSources(
    files.filter(
      (file) =>
        (TEXT.test(file) || /(?:LICENSE|\.(?:txt|ndjson|patch|lock|sql))$/.test(file)) &&
        file !== "scripts/rename-internal-names.ts",
    ),
  );
  const reasons = new Map<
    string,
    { count: number; files: Set<string>; names: Map<string, number> }
  >();
  const add = (reason: string, file: string, name: string) => {
    const entry = reasons.get(reason) ?? { count: 0, files: new Set(), names: new Map() };
    entry.count++;
    entry.files.add(file);
    entry.names.set(name, (entry.names.get(name) ?? 0) + 1);
    reasons.set(reason, entry);
  };
  const unexplained: Array<string> = [];
  for (const { file, text } of sources) {
    const kept = KEPT.map((entry) => ({
      ...entry,
      ranges:
        entry.text === undefined
          ? []
          : Array.from(text.matchAll(entry.text), (match) => [
              match.index,
              match.index + match[0].length,
            ]),
    }));
    for (const match of text.matchAll(ANY_NAME)) {
      const at = match.index + match[0].search(/[tT]3/);
      const from = text.slice(Math.max(0, at - 60), at).search(/[\w@./:-]*$/);
      const start = Math.max(0, at - 60) + from;
      const name = /^[\w@./:-]*(?: Code)?/.exec(text.slice(start))?.[0] ?? "T3";
      // A long run without a break is a hash or an encoded picture.
      if (name.length > 200 || /[A-Za-z0-9+/]{60}/.test(text.slice(Math.max(0, at - 60), at + 60)))
        continue;
      const reason =
        kept.find(({ ranges }) => ranges.some(([begin, end]) => begin! <= at && at < end!)) ??
        kept.find((entry) => entry.file?.test(file));
      if (reason) add(reason.reason, file, name.slice(0, 60));
      else unexplained.push(`${file}:${text.slice(0, at).split("\n").length} ${name}`);
    }
  }
  for (const [reason, { count, files: inFiles, names }] of [...reasons].toSorted(
    ([, left], [, right]) => right.count - left.count,
  )) {
    const common = [...names].toSorted(([, left], [, right]) => right - left).slice(0, 12);
    yield* Console.log(
      `\n${reason}: ${count} in ${inFiles.size} files\n  ${common.map(([name, times]) => `${name} (${times})`).join(", ")}`,
    );
  }
  if (unexplained.length > 0) {
    yield* Console.log(`\nNo reason known: ${unexplained.length}\n  ${unexplained.join("\n  ")}`);
    return yield* new RenameError({
      detail: "Run the script without --list, or add what must stay to KEPT with its reason.",
    });
  }
});

const command = Command.make(
  "rename-internal-names",
  {
    list: Flag.Boolean("list").pipe(
      Flag.withDescription("Only list the T3 names that are left, with their reasons."),
      Flag.withDefault(false),
    ),
  },
  ({ list: onlyList }) => (onlyList ? list : rename),
).pipe(Command.withDescription("Give the code Concordia's names where it still has T3 Code's."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
