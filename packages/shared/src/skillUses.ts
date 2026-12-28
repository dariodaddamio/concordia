import type { OrchestrationV2SkillUse } from "@concordia/contracts";

import { SKILL_MENTION_PATTERN } from "./composerInlineTokens.ts";
import { classifyToolActivity, collectToolFilePaths, skillInvocation } from "./toolActivity.ts";

type SkillUseSignal = Pick<OrchestrationV2SkillUse, "name" | "how" | "path" | "command">;

/** The parts of a turn item that can show a skill, as the server reads them without its output. */
export interface SkillUseSource {
  readonly type: string;
  readonly status: string;
  readonly toolName?: string | null | undefined;
  readonly input?: unknown;
  readonly text?: string | null | undefined;
  readonly createdBy?: string | null | undefined;
  readonly senderThreadId?: string | null | undefined;
}

const SKILL_FILE = /^(?:.*[\\/])?([^\\/]+)[\\/]SKILL\.md$/;
const SKILL_FILE_IN_COMMAND =
  /"([^"\n]+[\\/]SKILL\.md)"|'([^'\n]+[\\/]SKILL\.md)'|([^\s'"`;|&<>()]+[\\/]SKILL\.md)/g;
const COMMAND_PART = /\r?\n|&&|\|\|?|;/;
/** Programs that print a file. Searching, listing or writing one does not read the skill. */
const PRINTS_FILE =
  /^\s*(?:\S*(?:sh|zsh|cmd|cmd\.exe|powershell|powershell\.exe|pwsh)\s+(?:[-/]\w+\s+)+["']?\s*)?(?:cat|bat|head|tail|less|more|nl|type|gc|get-content|sed\s+-n)\s/i;

function fileSignal(path: string): SkillUseSignal | undefined {
  const name = SKILL_FILE.exec(path)?.[1];
  // A pattern or a variable names no single skill.
  return name === undefined || /[*?$%{}[\]]/.test(path) ? undefined : { name, how: "read", path };
}

const distinct = (signals: ReadonlyArray<SkillUseSignal | undefined>) => [
  ...new Map(
    signals.flatMap((signal) => (signal ? [[signal.name, signal] as const] : [])),
  ).values(),
];

function commandSignals(command: string) {
  if (!command.includes("SKILL.md")) return [];
  return distinct(
    command
      .split(COMMAND_PART)
      .filter((part) => PRINTS_FILE.test(part) && !part.includes(">"))
      .flatMap((part) =>
        [...part.matchAll(SKILL_FILE_IN_COMMAND)].map((match) =>
          fileSignal(match[1] ?? match[2] ?? match[3]!),
        ),
      ),
  );
}

function messageSignals(text: string): ReadonlyArray<SkillUseSignal> {
  const command = /^\s*\/(?:skill:)?([a-z0-9][\w-]*(?::[\w-]+)*)(?=\s|$)/i.exec(text)?.[1];
  return [
    ...(command === undefined ? [] : [{ name: command, how: "mentioned", command: true } as const]),
    ...[...text.matchAll(SKILL_MENTION_PATTERN)].flatMap((match) =>
      match[2] ? [{ name: match[2], how: "mentioned" } as const] : [],
    ),
  ];
}

/**
 * What one turn item says about skills. A mention is only text here: the client knows which names
 * are skills, and which agents are handed one that is mentioned.
 */
export function skillSignals(item: SkillUseSource): ReadonlyArray<SkillUseSignal> {
  if (item.type === "user_message") {
    return item.createdBy === "user" && item.senderThreadId == null && item.text
      ? messageSignals(item.text)
      : [];
  }
  if (item.type === "command_execution") {
    return item.status === "completed" && typeof item.input === "string"
      ? commandSignals(item.input)
      : [];
  }
  if (item.type !== "dynamic_tool") return [];
  const invocation = skillInvocation(item.toolName, item.input);
  if (invocation !== undefined) {
    return item.status === "running" || item.status === "completed"
      ? [{ name: invocation.name, how: "loaded" }]
      : [];
  }
  if (
    item.status !== "completed" ||
    classifyToolActivity({ data: { toolName: item.toolName } }) !== "read"
  ) {
    return [];
  }
  return distinct(collectToolFilePaths({ input: item.input }).map(fileSignal));
}
